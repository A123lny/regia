"use server";

// Blocco AO: pubblicazione Facebook di una bozza approvata.
//
// publishDraftToFacebookNowAction(draftId):
//   - richiede content.publish capability
//   - verifica che la bozza sia approved/scheduled (non draft, non già pub)
//   - decide isTest = brand.testModeEnabled (pubblica con published=false)
//   - carica credentials Facebook del brand (pageId + pageAccessToken)
//   - carica media asset se presente (image/video)
//   - chiama publishFacebookPost
//   - salva outcome in content_drafts (published_platform_post_id, ecc.)
//   - audit event editorial.draft_published_on_facebook o
//     editorial.draft_facebook_publish_failed
//
// deleteFacebookPostOfDraftAction(draftId):
//   - cancella il post da Facebook via Graph DELETE
//   - resetta i campi published_* nella bozza
//   - utile per modalità test
//
// Entrambe le action riutilizzano publishDraftToFacebookCore() che è
// invocabile anche dal cron publisher (server-only, no session).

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
import { getMediaAssetById } from "@/modules/m04-media/public";
import {
  publishFacebookPost,
  deleteFacebookPost,
  getFacebookPostPermalink,
} from "@/lib/meta/publisher";
import { MetaOauthError } from "@/lib/meta/oauth";

export type FacebookPublishResult =
  | {
      ok: true;
      platformPostId: string;
      permalinkUrl: string | null;
      isTest: boolean;
    }
  | {
      ok: false;
      errorCode: string | null;
      errorMessage: string;
    };

// Core function: può essere chiamata da server action user o da cron
// (senza sessione). Riceve il draftId + organizationId per la tenancy.
export async function publishDraftToFacebookCore(input: {
  draftId: string;
  organizationId: string;
  triggeredBy: "user" | "cron";
  actorUserId?: string | null;
}): Promise<FacebookPublishResult> {
  const draft = await getContentDraft(input.draftId, input.organizationId);
  if (!draft) return { ok: false, errorCode: null, errorMessage: "Bozza non trovata." };

  // Pre-check stato: approved o scheduled vanno bene; published/rejected no.
  if (draft.status === "published" && !draft.publishedInTest) {
    return {
      ok: false,
      errorCode: null,
      errorMessage: "La bozza è già pubblicata in modalità reale.",
    };
  }
  if (draft.status === "rejected") {
    return {
      ok: false,
      errorCode: null,
      errorMessage: "La bozza è rifiutata, non pubblicabile.",
    };
  }
  if (draft.status === "draft") {
    return {
      ok: false,
      errorCode: null,
      errorMessage: "La bozza non è approvata, non pubblicabile.",
    };
  }

  const brand = await getBrandById(input.organizationId, draft.brandId);
  if (!brand) {
    return { ok: false, errorCode: null, errorMessage: "Marchio non trovato." };
  }

  const accounts = await listBrandSocialAccounts(input.organizationId, brand.id);
  const fb = accounts.find((a) => a.platform === "facebook" && a.isConnected);
  const pageId = fb?.credentials?.["page_id"] ?? "";
  const pageToken = fb?.credentials?.["page_access_token"] ?? "";
  if (!pageId || !pageToken) {
    return {
      ok: false,
      errorCode: null,
      errorMessage: `Pagina Facebook non collegata al marchio ${brand.displayName}. Collegala in Impostazioni → Account social.`,
    };
  }

  const isTest = brand.testModeEnabled === true;
  const message = (draft.generatedText || draft.themeInput || "").trim();
  if (!message) {
    return { ok: false, errorCode: null, errorMessage: "Testo bozza vuoto." };
  }

  // Media: se c'è un asset image/video allegato, lo passiamo al publisher.
  let imageUrl: string | undefined;
  let videoUrl: string | undefined;
  if (draft.mediaAssetId) {
    const asset = await getMediaAssetById(input.organizationId, draft.mediaAssetId);
    if (asset) {
      if (asset.contentType.startsWith("image/")) imageUrl = asset.signedUrl;
      else if (asset.contentType.startsWith("video/")) videoUrl = asset.signedUrl;
    }
  }

  console.log("[fb-publish] start", {
    draftId: input.draftId,
    brandSlug: brand.slug,
    pageId,
    isTest,
    triggeredBy: input.triggeredBy,
    hasImage: !!imageUrl,
    hasVideo: !!videoUrl,
    messageLength: message.length,
  });

  try {
    const r = await publishFacebookPost({
      pageId,
      pageAccessToken: pageToken,
      message,
      ...(imageUrl ? { imageUrl } : {}),
      ...(videoUrl ? { videoUrl } : {}),
      published: !isTest,
    });
    // Se Meta non ha ritornato permalink, chiediamolo (best effort).
    let permalink = r.permalinkUrl;
    if (!permalink && !isTest) {
      permalink = await getFacebookPostPermalink({
        platformPostId: r.platformPostId,
        pageAccessToken: pageToken,
      });
    }
    await markDraftFacebookOutcome({
      draftId: input.draftId,
      organizationId: input.organizationId,
      platformPostId: r.platformPostId,
      permalinkUrl: permalink,
      isTest,
    });
    await logAuditEvent({
      organizationId: input.organizationId,
      actorUserId: input.actorUserId ?? null,
      actorKind: input.triggeredBy === "cron" ? "system" : "user",
      action: isTest
        ? "editorial.draft_published_on_facebook_test"
        : "editorial.draft_published_on_facebook",
      target: `brand:${brand.slug}`,
      details: {
        draftId: input.draftId,
        pageId,
        platformPostId: r.platformPostId,
        permalinkUrl: permalink,
        isTest,
        triggeredBy: input.triggeredBy,
        hasImage: !!imageUrl,
        hasVideo: !!videoUrl,
      },
    });
    console.log("[fb-publish] OK", {
      draftId: input.draftId,
      platformPostId: r.platformPostId,
      isTest,
    });
    return { ok: true, platformPostId: r.platformPostId, permalinkUrl: permalink, isTest };
  } catch (err) {
    const code = err instanceof MetaOauthError ? String(err.status) : "0";
    const message = err instanceof Error ? err.message : "Errore Meta sconosciuto.";
    console.error("[fb-publish] FAILED", {
      draftId: input.draftId,
      brandSlug: brand.slug,
      code,
      message,
    });
    await markDraftFacebookOutcome({
      draftId: input.draftId,
      organizationId: input.organizationId,
      errorCode: code,
      errorMessage: message,
    });
    await logAuditEvent({
      organizationId: input.organizationId,
      actorUserId: input.actorUserId ?? null,
      actorKind: input.triggeredBy === "cron" ? "system" : "user",
      action: "editorial.draft_facebook_publish_failed",
      target: `brand:${brand.slug}`,
      details: {
        draftId: input.draftId,
        pageId,
        errorCode: code,
        errorMessage: message,
        isTest,
        triggeredBy: input.triggeredBy,
      },
    });
    return { ok: false, errorCode: code, errorMessage: message };
  }
}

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
