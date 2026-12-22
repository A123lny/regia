"use server";

// Blocco AO: Server Actions (session-checked) per pubblicazione Facebook.
// Il CORE (publishDraftToFacebookCore) sta in src/lib/meta/
// facebook-publish-core.ts con "server-only": NON e' esposto come
// server action — altrimenti un client attaccante potrebbe passare
// organizationId arbitrario per publish cross-tenant.

import { revalidatePath } from "next/cache";
import { getSessionOrRedirect } from "@/lib/auth/session";
import { requireCapability } from "@/lib/auth/permissions";
import { logAuditEvent } from "@/lib/audit/log";
import {
  getBrandById,
  listBrandSocialAccounts,
} from "@/modules/m02-brand/public";
import {
  getContentDraft,
  markDraftFacebookOutcome,
} from "@/modules/m03-editorial/public";
import {
  deleteFacebookPost,
  verifyFacebookPostExists,
  listRecentFacebookPosts,
} from "@/lib/meta/publisher";
import {
  publishDraftToFacebookCore,
  type FacebookPublishResult,
} from "@/lib/meta/facebook-publish-core";

export type { FacebookPublishResult };

export async function publishDraftToFacebookNowAction(input: {
  draftId: string;
}): Promise<FacebookPublishResult> {
  const session = await getSessionOrRedirect();
  try {
    requireCapability(session, "content.publish");
  } catch (err) {
    return {
      ok: false,
      errorCode: null,
      errorMessage: err instanceof Error ? err.message : "Non autorizzato.",
    };
  }
  const r = await publishDraftToFacebookCore({
    draftId: input.draftId,
    organizationId: session.organizationId,
    triggeredBy: "user",
    actorUserId: session.userId,
  });
  // Ricostruisci il brand slug per revalidate.
  const draft = await getContentDraft(input.draftId, session.organizationId);
  if (draft) {
    const brand = await getBrandById(session.organizationId, draft.brandId);
    if (brand) {
      revalidatePath(`/contenuti/${brand.slug}/${draft.id}`);
      revalidatePath(`/contenuti/${brand.slug}`);
    }
  }
  return r;
}

/**
 * Blocco AQ: estrae il formato post_id "{page_id}_{status_id}" da un input
 * che puo' essere:
 *  - gia' quel formato (passthrough)
 *  - un URL FB con pfbid (opaque) — in quel caso ritorna pfbid per lookup
 *  - un URL FB con story_fbid=... numerico MATCHATO su page_id del brand
 *  - URL /{page_vanity}/posts/{numeric}: compose con pageId del brand
 *  - URL /{page_vanity}/posts/{non-numeric-non-pfbid}: rifiutato (ambiguo)
 *
 * Security hardening (sec review): se story.php?id=Y e Y != pageId del
 * brand → RIFIUTATO (il post appartiene ad altra Pagina). Mai fallback
 * su pathname-only match per /permalink.php o /story.php.
 */
function extractPlatformPostId(
  raw: string,
  pageId: string,
): {
  id: string | null;
  pfbid: string | null;
  permalinkPath: string | null;
  error?: string;
} {
  const s = raw.trim();
  // Formato nativo
  if (/^\d+_\d+$/.test(s)) return { id: s, pfbid: null, permalinkPath: null };
  // URL FB? prova a parsarlo
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    return {
      id: null,
      pfbid: null,
      permalinkPath: null,
      error: "Input non riconosciuto: inserire URL del post Facebook o post_id nativo.",
    };
  }
  if (!/facebook\.com$/i.test(u.hostname) && !/^(m|www|web|business)\.facebook\.com$/i.test(u.hostname)) {
    return {
      id: null,
      pfbid: null,
      permalinkPath: null,
      error: "L'URL non appartiene a facebook.com.",
    };
  }
  // Casi story.php / permalink.php con query params numerici.
  const storyFbid = u.searchParams.get("story_fbid");
  const idParam = u.searchParams.get("id");
  if (storyFbid && idParam) {
    if (!/^\d+$/.test(storyFbid) || !/^\d+$/.test(idParam)) {
      return {
        id: null,
        pfbid: null,
        permalinkPath: null,
        error: "URL FB con parametri non numerici: non supportato.",
      };
    }
    // RIFIUTO esplicito: se id != pageId del brand corrente, e' un post di
    // un'altra Pagina. Non lo accettiamo come candidato.
    if (idParam !== pageId) {
      return {
        id: null,
        pfbid: null,
        permalinkPath: null,
        error: `L'URL punta a un post della Pagina ${idParam}, diversa da quella del marchio (${pageId}).`,
      };
    }
    return { id: `${pageId}_${storyFbid}`, pfbid: null, permalinkPath: null };
  }
  // /{page_vanity}/posts/{token}
  const m = u.pathname.match(/\/posts\/([^/?#]+)/);
  if (m && m[1]) {
    const tail = m[1];
    if (/^\d+$/.test(tail)) {
      return { id: `${pageId}_${tail}`, pfbid: null, permalinkPath: null };
    }
    if (tail.startsWith("pfbid")) {
      // pfbid richiede lookup via /me/accounts/posts; passiamo pathname non URL
      // intero per il match (strippa query ambigui).
      return { id: null, pfbid: tail, permalinkPath: u.pathname };
    }
    return {
      id: null,
      pfbid: null,
      permalinkPath: null,
      error: `Segmento posts/ non riconosciuto: "${tail}". Incolla l'ID nativo nel formato page_id_status_id.`,
    };
  }
  return {
    id: null,
    pfbid: null,
    permalinkPath: null,
    error: "URL Facebook non riconosciuto: deve contenere /posts/ o ?story_fbid=&id=.",
  };
}

/**
 * Blocco AO hotfix + AQ: recupero bozza pubblicata su Facebook ma non
 * salvata localmente. L'utente puo' ora incollare:
 *   - il formato nativo {page_id}_{status_id} (fastest path)
 *   - un URL del post (con pfbid o numerico) → risolviamo via GET /{page-id}/posts
 *     matchando permalink_url o testo.
 * Salva post_id + permalink_url + published_at = created_time reale.
 */
export async function linkDraftToExistingFacebookPostAction(input: {
  draftId: string;
  // Accetta sia post_id "num_num" sia un URL FB completo.
  platformPostIdOrUrl: string;
}): Promise<{ ok: boolean; error?: string; permalinkUrl?: string | null }> {
  const session = await getSessionOrRedirect();
  try {
    requireCapability(session, "content.publish");
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Non autorizzato." };
  }

  const draft = await getContentDraft(input.draftId, session.organizationId);
  if (!draft) return { ok: false, error: "Bozza non trovata." };
  if (draft.publishedPlatformPostId) {
    return {
      ok: false,
      error: `La bozza e' gia' collegata al post ${draft.publishedPlatformPostId}.`,
    };
  }
  // Workflow gate: solo bozze in stato "pronto a pubblicare" (approved o
  // scheduled). Impedisce di collegare bozze draft/rejected o gia' published.
  if (draft.status !== "approved" && draft.status !== "scheduled") {
    return {
      ok: false,
      error: `La bozza e' in stato ${draft.status}, non collegabile a un post Facebook.`,
    };
  }
  const brand = await getBrandById(session.organizationId, draft.brandId);
  if (!brand) return { ok: false, error: "Marchio non trovato." };
  const accounts = await listBrandSocialAccounts(session.organizationId, brand.id);
  const fb = accounts.find((a) => a.platform === "facebook" && a.isConnected);
  const pageToken = fb?.credentials?.["page_access_token"] ?? "";
  const pageId = fb?.credentials?.["page_id"] ?? "";
  if (!pageToken || !pageId) {
    return { ok: false, error: "Pagina Facebook non collegata al marchio." };
  }
  // Blocco AQ + hardening: parsing input stretto. Modi di risoluzione:
  //   a) passthrough se gia' "num_num"
  //   b) URL con id numerico o story_fbid matchante pageId → compose diretto
  //   c) URL con pfbid → lookup per pfbid in permalink_url (match esatto)
  // RIFIUTATO (non esistono piu' fallback ambigui):
  //   - URL di altre Pagine (checked in extractPlatformPostId)
  //   - pathname-only match su /story.php /permalink.php
  //   - text matching su message (produce false-positive)
  const parsed = extractPlatformPostId(input.platformPostIdOrUrl, pageId);
  if (parsed.error) {
    return { ok: false, error: parsed.error };
  }
  let cleanPostId = parsed.id;
  let info: { permalinkUrl: string | null; message: string | null; createdTime: string | null } | null =
    null;

  if (!cleanPostId) {
    // Solo path: pfbid. Lookup nei 50 post recenti e match deve essere UNICO.
    if (!parsed.pfbid) {
      return {
        ok: false,
        error: "Input non risolvibile: incolla l'ID nativo nel formato page_id_status_id.",
      };
    }
    let recents;
    try {
      recents = await listRecentFacebookPosts({
        pageId,
        pageAccessToken: pageToken,
        limit: 50,
      });
    } catch (err) {
      return {
        ok: false,
        error: `Impossibile leggere i post dalla Pagina: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
    const candidates = recents.filter((p) => p.permalinkUrl?.includes(parsed.pfbid!));
    if (candidates.length === 0) {
      return {
        ok: false,
        error:
          "Post non trovato tra gli ultimi 50 della Pagina. Prova a incollare l'ID nativo nel formato page_id_status_id (visibile in Strumenti di pubblicazione).",
      };
    }
    if (candidates.length > 1) {
      return {
        ok: false,
        error: `Il pfbid matcha ${candidates.length} post: ambiguo, incolla l'ID nativo.`,
      };
    }
    const match = candidates[0]!;
    cleanPostId = match.id;
    info = {
      permalinkUrl: match.permalinkUrl,
      message: match.message,
      createdTime: match.createdTime,
    };
  }

  // A questo punto cleanPostId e' valorizzato: safety check prefisso.
  if (!cleanPostId.startsWith(pageId + "_")) {
    return {
      ok: false,
      error: `Il post_id non appartiene alla Pagina collegata al marchio (atteso prefisso ${pageId}_).`,
    };
  }

  // Se non abbiamo gia' info dal lookup posts/, verifica l'id direttamente.
  if (!info) {
    try {
      info = await verifyFacebookPostExists({
        platformPostId: cleanPostId,
        pageAccessToken: pageToken,
      });
    } catch (err) {
      return {
        ok: false,
        error: `Meta non riconosce questo post: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }

  // Safety check 2 (contenuto): il post FB deve essere "lo stesso" della
  // bozza, non un altro post della Pagina. Altrimenti il bottone "Elimina da
  // Facebook" piu' tardi cancellerebbe un post non correlato. Richiediamo:
  //   a) created_time > approved_at (il post FB e' posteriore all'approvazione)
  //   b) match del testo: i primi 40 caratteri non-whitespace del testo bozza
  //      devono comparire nel message FB (foto senza caption → message null, in
  //      quel caso saltiamo il check b).
  if (!draft.approvedAt) {
    return {
      ok: false,
      error: "La bozza non ha una data di approvazione: collegamento non sicuro.",
    };
  }
  if (info.createdTime) {
    const createdMs = Date.parse(info.createdTime);
    const approvedMs = Date.parse(draft.approvedAt);
    if (Number.isFinite(createdMs) && Number.isFinite(approvedMs) && createdMs < approvedMs) {
      return {
        ok: false,
        error: `Il post FB (${info.createdTime}) e' precedente all'approvazione della bozza (${draft.approvedAt}): sembra un post diverso.`,
      };
    }
  }
  if (info.message) {
    const normalize = (s: string) => s.replace(/\s+/g, "").toLowerCase();
    const expected = normalize(draft.generatedText || draft.themeInput || "").slice(0, 40);
    if (expected.length >= 10) {
      const actual = normalize(info.message);
      if (!actual.includes(expected)) {
        return {
          ok: false,
          error:
            "Il testo del post FB non corrisponde al testo della bozza (primi 40 caratteri): sembra un post diverso. Verifica il post_id.",
        };
      }
    }
  }

  await markDraftFacebookOutcome({
    draftId: input.draftId,
    organizationId: session.organizationId,
    platformPostId: cleanPostId,
    permalinkUrl: info.permalinkUrl,
    isTest: brand.testModeEnabled === true,
    // Blocco AQ: usa created_time reale dal post FB come published_at,
    // non l'ora del collegamento. Fallback a ora corrente se assente.
    ...(info.createdTime ? { publishedAtIso: info.createdTime } : {}),
  });
  await logAuditEvent({
    organizationId: session.organizationId,
    actorUserId: session.userId,
    actorKind: "user",
    action: "editorial.draft_facebook_post_linked_manually",
    target: `brand:${brand.slug}`,
    details: {
      draftId: input.draftId,
      platformPostId: cleanPostId,
      permalinkUrl: info.permalinkUrl,
      fbCreatedTime: info.createdTime,
      fbMessagePreview: info.message?.slice(0, 120) ?? null,
    },
  });
  revalidatePath(`/contenuti/${brand.slug}/${input.draftId}`);
  revalidatePath(`/contenuti/${brand.slug}`);
  return { ok: true, permalinkUrl: info.permalinkUrl };
}

export async function deleteFacebookPostOfDraftAction(input: {
  draftId: string;
}): Promise<{ ok: boolean; error?: string }> {
  const session = await getSessionOrRedirect();
  try {
    requireCapability(session, "content.publish");
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Non autorizzato." };
  }

  const draft = await getContentDraft(input.draftId, session.organizationId);
  if (!draft) return { ok: false, error: "Bozza non trovata." };
  if (!draft.publishedPlatformPostId) {
    return { ok: false, error: "Nessun post Facebook da eliminare." };
  }
  const brand = await getBrandById(session.organizationId, draft.brandId);
  if (!brand) return { ok: false, error: "Marchio non trovato." };
  const accounts = await listBrandSocialAccounts(session.organizationId, brand.id);
  const fb = accounts.find((a) => a.platform === "facebook" && a.isConnected);
  const pageToken = fb?.credentials?.["page_access_token"] ?? "";
  if (!pageToken) {
    return {
      ok: false,
      error:
        "Pagina Facebook non più collegata. Collega di nuovo e ritenta.",
    };
  }

  try {
    await deleteFacebookPost({
      platformPostId: draft.publishedPlatformPostId,
      pageAccessToken: pageToken,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Errore Meta sconosciuto.";
    return { ok: false, error: `Meta ha rifiutato la cancellazione: ${msg}` };
  }

  // Azzera manualmente i campi FB (il markDraftFacebookOutcome accetta
  // undefined ma la nostra firma exactOptional non lo permette senza
  // passarli: facciamolo via admin client).
  const { getAdminClient } = await import("@/lib/db/admin");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = getAdminClient() as any;
  await admin
    .from("content_drafts")
    .update({
      published_platform_post_id: null,
      published_permalink_url: null,
      published_in_test: false,
      publish_error_code: null,
      publish_error_message: null,
    })
    .eq("id", input.draftId)
    .eq("organization_id", session.organizationId);

  await logAuditEvent({
    organizationId: session.organizationId,
    actorUserId: session.userId,
    actorKind: "user",
    action: "editorial.draft_facebook_post_deleted",
    target: `brand:${brand.slug}`,
    details: {
      draftId: input.draftId,
      platformPostId: draft.publishedPlatformPostId,
      wasTest: draft.publishedInTest,
    },
  });
  revalidatePath(`/contenuti/${brand.slug}/${input.draftId}`);
  return { ok: true };
}
