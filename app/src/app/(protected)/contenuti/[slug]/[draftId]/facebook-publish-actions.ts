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
import { deleteFacebookPost, verifyFacebookPostExists } from "@/lib/meta/publisher";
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
 * Blocco AO hotfix: recupero bozza pubblicata su Facebook ma non salvata
 * localmente (es. constraint violation storica). L'utente incolla il
 * post_id dalla Pagina FB (formato {page_id}_{status_id}); il server
 * verifica che Meta lo restituisca e che il page token lo veda, poi
 * salva id+permalink nel content_drafts. Non pubblica nulla, solo link.
 */
export async function linkDraftToExistingFacebookPostAction(input: {
  draftId: string;
  platformPostId: string;
}): Promise<{ ok: boolean; error?: string; permalinkUrl?: string | null }> {
  const session = await getSessionOrRedirect();
  try {
    requireCapability(session, "content.publish");
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Non autorizzato." };
  }

  const cleanPostId = input.platformPostId.trim();
  if (!cleanPostId || !/^\d+_\d+$/.test(cleanPostId)) {
    return {
      ok: false,
      error:
        "Formato post_id non valido. Atteso: {page_id}_{status_id} (solo cifre e underscore).",
    };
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
  // Safety check 1 (pagina): l'id deve iniziare con il page_id del brand.
  // Previene errori cross-brand su Pagina altrui.
  if (!cleanPostId.startsWith(pageId + "_")) {
    return {
      ok: false,
      error: `Il post_id non appartiene alla Pagina collegata al marchio (atteso prefisso ${pageId}_).`,
    };
  }

  let info;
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
