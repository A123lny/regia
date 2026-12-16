"use server";

// Server actions "Modalità test pubblicazione" (Blocco AM).
//
// publishDraftInTestModeAction(draftId):
//   - richiede test_mode_enabled sul brand (else errore)
//   - carica brand_social_accounts (facebook + instagram)
//   - FB: Graph POST /{page_id}/feed con published=false + eventuale foto
//   - IG: simulazione (log + record DB con simulated=true)
//   - registra ogni post in meta_test_posts
//   - audit event brand.test_published / brand.test_simulated
//   - l'errore di Meta viene propagato ESATTO (codice + messaggio)
//
// deleteMetaTestPostAction(testPostId):
//   - DELETE Graph API per i FB reali
//   - marca il record come deleted_at (soft delete)
//
// listMetaTestPostsForDraftAction(draftId):
//   - per il pannello nel dettaglio bozza
//
// SECURITY:
//   - test_mode_enabled check: non si pubblica in test se il brand non è
//     in modalità test (prevenzione errori: niente post "fantasma" quando
//     Owner dimentica di spegnere il toggle in produzione... anzi, QUANDO
//     è spento non si può chiamare publishDraftInTestMode).
//   - tenant scope: ogni lookup è per organizationId.

import { revalidatePath } from "next/cache";
import { getSessionOrRedirect } from "@/lib/auth/session";
import { requireCapability } from "@/lib/auth/permissions";
import { logAuditEvent } from "@/lib/audit/log";
import {
  getBrandById,
  listBrandSocialAccounts,
  type BrandSocialAccount,
} from "@/modules/m02-brand/public";
import { getContentDraft } from "@/modules/m03-editorial/public";
import { getMediaAssetById } from "@/modules/m04-media/public";
import {
  publishFacebookTestPost,
  deleteFacebookPost,
} from "@/lib/meta/publisher";
import { MetaOauthError } from "@/lib/meta/oauth";
import {
  insertMetaTestPost,
  listMetaTestPostsForDraft,
  getMetaTestPostById,
  markMetaTestPostDeleted,
  type MetaTestPost,
} from "@/modules/m02-brand/public";

export type PublishTestResult = {
  ok: boolean;
  // Ogni canale ha il suo esito: può succedere che FB vada ma IG fallisca
  // o viceversa.
  facebook:
    | { attempted: true; ok: true; postId: string }
    | { attempted: true; ok: false; errorCode: number | null; errorMessage: string }
    | { attempted: false; reason: string };
  instagram:
    | { attempted: true; ok: true; simulated: true }
    | { attempted: false; reason: string };
};

function getCred(
  accounts: BrandSocialAccount[],
  platform: "facebook" | "instagram",
  key: string,
): string | null {
  const acc = accounts.find((a) => a.platform === platform && a.isConnected);
  const v = acc?.credentials?.[key];
  return v && v.length > 0 ? v : null;
}

export async function publishDraftInTestModeAction(input: {
  draftId: string;
}): Promise<PublishTestResult> {
  const session = await getSessionOrRedirect();
  requireCapability(session, "content.generate");

  const draft = await getContentDraft(input.draftId, session.organizationId);
  if (!draft) {
    return {
      ok: false,
      facebook: { attempted: false, reason: "Bozza non trovata." },
      instagram: { attempted: false, reason: "Bozza non trovata." },
    };
  }
  const brand = await getBrandById(session.organizationId, draft.brandId);
  if (!brand) {
    return {
      ok: false,
      facebook: { attempted: false, reason: "Marchio non trovato." },
      instagram: { attempted: false, reason: "Marchio non trovato." },
    };
  }
  if (!brand.testModeEnabled) {
    return {
      ok: false,
      facebook: {
        attempted: false,
        reason: `Modalità test non attiva sul marchio ${brand.displayName}. Attivala in Marchi → modifica → Modalità test.`,
      },
      instagram: {
        attempted: false,
        reason: "Modalità test non attiva sul marchio.",
      },
    };
  }

  const accounts = await listBrandSocialAccounts(session.organizationId, brand.id);
  const fbPageId = getCred(accounts, "facebook", "page_id");
  const fbToken = getCred(accounts, "facebook", "page_access_token");
  const igBusinessId = getCred(accounts, "instagram", "ig_business_account_id");

  // Media allegato: se c'è un'immagine, la passiamo a FB come photo post.
  // Video: FB /photos non accetta video — in F1 pubblichiamo solo testo in
  // quel caso (video publishing richiede flusso chunk upload separato).
  let imageUrl: string | undefined;
  if (draft.mediaAssetId) {
    const asset = await getMediaAssetById(session.organizationId, draft.mediaAssetId);
    if (asset && asset.contentType.startsWith("image/")) {
      imageUrl = asset.signedUrl;
    }
  }

  const message = (draft.generatedText || draft.themeInput || "").trim();
  if (!message) {
    return {
      ok: false,
      facebook: { attempted: false, reason: "Testo bozza vuoto." },
      instagram: { attempted: false, reason: "Testo bozza vuoto." },
    };
  }

  const result: PublishTestResult = {
    ok: true,
    facebook: { attempted: false, reason: "Account Facebook non collegato al marchio." },
    instagram: { attempted: false, reason: "Account Instagram non collegato al marchio." },
  };

  // ─── Facebook ──────────────────────────────────────────────────────
  if (fbPageId && fbToken) {
    try {
      const r = await publishFacebookTestPost({
        pageId: fbPageId,
        pageAccessToken: fbToken,
        message,
        ...(imageUrl && { imageUrl }),
      });
      await insertMetaTestPost({
        organizationId: session.organizationId,
        brandId: brand.id,
        draftId: draft.id,
        platform: "facebook",
        platformPostId: r.platformPostId,
        simulated: false,
        captionPreview: message.slice(0, 200),
        createdBy: session.userId,
      });
      await logAuditEvent({
        organizationId: session.organizationId,
        actorUserId: session.userId,
        actorKind: "user",
        action: "brand.test_published",
        target: `brand:${brand.slug}`,
        details: {
          platform: "facebook",
          draftId: draft.id,
          platformPostId: r.platformPostId,
          hasImage: Boolean(imageUrl),
          published: false,
        },
      });
      result.facebook = { attempted: true, ok: true, postId: r.platformPostId };
    } catch (err) {
      const code =
        err instanceof MetaOauthError ? err.status : err instanceof Error ? 0 : 0;
      const msg = err instanceof Error ? err.message : "Errore sconosciuto da Meta.";
      console.error("[meta-test] FB publish failed", {
        brandSlug: brand.slug,
        pageId: fbPageId,
        code,
        msg,
      });
      await logAuditEvent({
        organizationId: session.organizationId,
        actorUserId: session.userId,
        actorKind: "user",
        action: "brand.test_published_failed",
        target: `brand:${brand.slug}`,
        details: {
          platform: "facebook",
          draftId: draft.id,
          errorCode: code,
          errorMessage: msg,
        },
      });
      result.facebook = {
        attempted: true,
        ok: false,
        errorCode: code || null,
        errorMessage: msg,
      };
      result.ok = false;
    }
  }

  // ─── Instagram (simulazione) ───────────────────────────────────────
  if (igBusinessId) {
    try {
      await insertMetaTestPost({
        organizationId: session.organizationId,
        brandId: brand.id,
        draftId: draft.id,
        platform: "instagram",
        platformPostId: null,
        simulated: true,
        captionPreview: message.slice(0, 200),
        createdBy: session.userId,
      });
      await logAuditEvent({
        organizationId: session.organizationId,
        actorUserId: session.userId,
        actorKind: "user",
        action: "brand.test_simulated",
        target: `brand:${brand.slug}`,
        details: {
          platform: "instagram",
          draftId: draft.id,
          igBusinessAccountId: igBusinessId,
          hasImage: Boolean(imageUrl),
          note: "Instagram non supporta published=false: in modalità test il post è SOLO loggato, nessuna chiamata Graph.",
        },
      });
      result.instagram = { attempted: true, ok: true, simulated: true };
    } catch (err) {
      console.error("[meta-test] IG simulate insert failed", {
        err: err instanceof Error ? err.message : String(err),
      });
      // Non alziamo la bandiera ok=false per un fallimento di insert DB:
      // il "test" IG è solo cosmetico.
    }
  }

  revalidatePath(`/contenuti/${brand.slug}/${draft.id}`);
  return result;
}

export type DeleteTestPostResult =
  | { ok: true; deletedOnMeta: boolean; platform: "facebook" | "instagram" }
  | { ok: false; error: string };

export async function deleteMetaTestPostAction(input: {
  testPostId: string;
}): Promise<DeleteTestPostResult> {
  const session = await getSessionOrRedirect();
  requireCapability(session, "content.generate");

  const post = await getMetaTestPostById(session.organizationId, input.testPostId);
  if (!post) {
    return { ok: false, error: "Post di test non trovato o non appartiene alla tua org." };
  }
  if (post.deletedAt) {
    return { ok: true, deletedOnMeta: false, platform: post.platform };
  }

  // Simulato (IG): solo soft-delete locale, niente chiamata Graph.
  if (post.simulated || !post.platformPostId) {
    await markMetaTestPostDeleted(session.organizationId, post.id);
    await logAuditEvent({
      organizationId: session.organizationId,
      actorUserId: session.userId,
      actorKind: "user",
      action: "brand.test_post_deleted",
      target: `brand:${post.brandId}`,
      details: {
        platform: post.platform,
        testPostId: post.id,
        deletedOnMeta: false,
        simulated: true,
      },
    });
    return { ok: true, deletedOnMeta: false, platform: post.platform };
  }

  // FB reale: serve il page_access_token corrente del brand.
  const accounts = await listBrandSocialAccounts(session.organizationId, post.brandId);
  const fbToken = getCred(accounts, "facebook", "page_access_token");
  if (!fbToken) {
    return {
      ok: false,
      error:
        "Account Facebook non più collegato: impossibile cancellare il post. Collega di nuovo la Pagina e riprova.",
    };
  }

  try {
    await deleteFacebookPost({
      platformPostId: post.platformPostId,
      pageAccessToken: fbToken,
    });
  } catch (err) {
    const code = err instanceof MetaOauthError ? err.status : 0;
    const msg = err instanceof Error ? err.message : "Errore Meta sconosciuto.";
    console.error("[meta-test] FB delete failed", { postId: post.platformPostId, code, msg });
    return {
      ok: false,
      error: `Meta ha rifiutato la cancellazione: ${msg}`,
    };
  }

  await markMetaTestPostDeleted(session.organizationId, post.id);
  await logAuditEvent({
    organizationId: session.organizationId,
    actorUserId: session.userId,
    actorKind: "user",
    action: "brand.test_post_deleted",
    target: `brand:${post.brandId}`,
    details: {
      platform: post.platform,
      testPostId: post.id,
      platformPostId: post.platformPostId,
      deletedOnMeta: true,
    },
  });
  revalidatePath("/contenuti");
  return { ok: true, deletedOnMeta: true, platform: post.platform };
}

export async function listMetaTestPostsForDraftAction(input: {
  draftId: string;
}): Promise<MetaTestPost[]> {
  const session = await getSessionOrRedirect();
  requireCapability(session, "content.generate");
  return listMetaTestPostsForDraft(session.organizationId, input.draftId);
}
