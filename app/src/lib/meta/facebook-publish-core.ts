// Blocco AO hardening: core di pubblicazione Facebook server-only.
//
// IMPORTANTE: questo file ha `import "server-only"` e NON ha "use server".
// Questo significa:
//  - NON è esposto come server action al client (no RPC endpoint generato
//    automaticamente da Next); solo codice server può importarlo.
//  - Non è attaccabile cross-tenant via IDOR passando organizationId
//    arbitrario dal client.
// I caller legittimi sono:
//  - /api/cron/fal-video-recovery (cron, con CRON_SECRET)
//  - /contenuti/[slug]/[draftId]/facebook-publish-actions.ts
//    (server actions session-checked)
//
// La versione precedente aveva questa funzione in un file "use server"
// → ogni chiamata dal client era un RPC endpoint autogenerato, bypassando
// la tenancy. CRITICAL security fix.

import "server-only";
import { logAuditEvent } from "@/lib/audit/log";
import {
  getBrandById,
  listBrandSocialAccounts,
} from "@/modules/m02-brand/public";
import {
  getContentDraft,
  markDraftFacebookOutcome,
  claimDraftForFacebookPublish,
  releaseDraftFacebookPublishLock,
} from "@/modules/m03-editorial/public";
import { getAdsOrgConfig } from "@/modules/m13-governance/public";
import { getMediaAssetById } from "@/modules/m04-media/public";
import {
  publishFacebookPost,
  getFacebookPostPermalink,
} from "@/lib/meta/publisher";
import { MetaOauthError } from "@/lib/meta/oauth";

export type FacebookPublishResult =
  | {
      ok: true;
      platformPostId: string;
      permalinkUrl: string | null;
      isTest: boolean;
      // Blocco AO hotfix: true quando il post e' uscito su Meta MA il
      // salvataggio locale (status/published_at) e' fallito. La UI mostra
      // un warning giallo invece di un success verde pieno.
      savedLocally: boolean;
      saveWarning?: string;
    }
  | {
      ok: false;
      errorCode: string | null;
      errorMessage: string;
    };

export async function publishDraftToFacebookCore(input: {
  draftId: string;
  organizationId: string;
  triggeredBy: "user" | "cron";
  actorUserId?: string | null;
}): Promise<FacebookPublishResult> {
  // Blocco AS: PRE-CHECK app mode. Se l'app Meta e' in Development, il
  // post sarebbe invisibile al pubblico (solo admin dell'app lo vedono).
  // Blocca prima del claim atomico per non sprecare lock e per dare
  // messaggio preciso all'UI.
  const adsConfig = await getAdsOrgConfig(input.organizationId);
  if (!adsConfig.metaAppLiveMode) {
    return {
      ok: false,
      errorCode: "APP_IN_DEVELOPMENT",
      errorMessage:
        "L'app Meta e' in modalita' sviluppo: il post lo vedrebbero solo gli amministratori. Passa l'app in Live prima di pubblicare (Impostazioni → Meta Ads → App Meta in Live mode).",
    };
  }

  // Claim ATOMICO (lock ottimistico TTL 15 min). Se la bozza è già stata
  // presa in carico da un'altra run (cron parallelo, o cron+bottone
  // simultanei) → abort, evita double-publish su Facebook.
  const claimed = await claimDraftForFacebookPublish({
    draftId: input.draftId,
    organizationId: input.organizationId,
    // AR sec: ripete le condizioni di listScheduledDue nel claim atomico
    // solo quando la publish viene dal cron (TOCTOU protection). Il bottone
    // "Pubblica ora" dell'Owner deve poter pubblicare anche bozze scadute.
    triggeredBy: input.triggeredBy,
  });
  if (!claimed) {
    // Riprova a leggere il draft per diagnostica messaggio:
    const draft = await getContentDraft(input.draftId, input.organizationId);
    if (!draft) {
      return { ok: false, errorCode: null, errorMessage: "Bozza non trovata." };
    }
    if (draft.publishedPlatformPostId) {
      return {
        ok: false,
        errorCode: null,
        errorMessage: `La bozza è già stata pubblicata su Facebook (post ${draft.publishedPlatformPostId}).`,
      };
    }
    if (draft.status === "published") {
      return {
        ok: false,
        errorCode: null,
        errorMessage: "La bozza è già pubblicata.",
      };
    }
    if (draft.status === "draft" || draft.status === "rejected") {
      return {
        ok: false,
        errorCode: null,
        errorMessage: `La bozza è in stato ${draft.status}, non pubblicabile.`,
      };
    }
    return {
      ok: false,
      errorCode: null,
      errorMessage:
        "Un'altra esecuzione sta già pubblicando questa bozza (lock attivo). Riprova tra qualche secondo.",
    };
  }
  const draft = claimed;

  const brand = await getBrandById(input.organizationId, draft.brandId);
  if (!brand) {
    await releaseDraftFacebookPublishLock({
      draftId: input.draftId,
      organizationId: input.organizationId,
    });
    return { ok: false, errorCode: null, errorMessage: "Marchio non trovato." };
  }

  // AR sec hardening: re-check brand state DOPO il claim (TOCTOU). Il claim
  // atomico su content_drafts non guarda la riga brands → tra listScheduledDue
  // e ora il brand potrebbe essere stato archiviato o l'interruttore spento.
  // Rifiutiamo solo per cron: per "Pubblica ora" dell'Owner su brand attivo
  // lasciamo la publish (brand archiviato comunque non arriva qui — niente
  // page token). isArchived blocca anche manual: non si pubblica da archivio.
  if (brand.isArchived) {
    await releaseDraftFacebookPublishLock({
      draftId: input.draftId,
      organizationId: input.organizationId,
    });
    return {
      ok: false,
      errorCode: null,
      errorMessage: `Il marchio ${brand.displayName} e' archiviato: non pubblicabile.`,
    };
  }
  if (input.triggeredBy === "cron" && !brand.autoPublishFacebookEnabled) {
    await releaseDraftFacebookPublishLock({
      draftId: input.draftId,
      organizationId: input.organizationId,
    });
    return {
      ok: false,
      errorCode: null,
      errorMessage: `Pubblicazione automatica spenta per ${brand.displayName}: il cron non pubblica.`,
    };
  }

  const accounts = await listBrandSocialAccounts(input.organizationId, brand.id);
  const fb = accounts.find((a) => a.platform === "facebook" && a.isConnected);
  const pageId = fb?.credentials?.["page_id"] ?? "";
  const pageToken = fb?.credentials?.["page_access_token"] ?? "";
  if (!pageId || !pageToken) {
    await releaseDraftFacebookPublishLock({
      draftId: input.draftId,
      organizationId: input.organizationId,
    });
    return {
      ok: false,
      errorCode: null,
      errorMessage: `Pagina Facebook non collegata al marchio ${brand.displayName}. Collegala in Impostazioni → Account social.`,
    };
  }

  const isTest = brand.testModeEnabled === true;
  const message = (draft.generatedText || draft.themeInput || "").trim();
  if (!message) {
    await releaseDraftFacebookPublishLock({
      draftId: input.draftId,
      organizationId: input.organizationId,
    });
    return { ok: false, errorCode: null, errorMessage: "Testo bozza vuoto." };
  }

  let imageUrl: string | undefined;
  let videoUrl: string | undefined;
  if (draft.mediaAssetId) {
    const asset = await getMediaAssetById(input.organizationId, draft.mediaAssetId);
    if (asset) {
      if (asset.contentType.startsWith("image/")) imageUrl = asset.signedUrl;
      else if (asset.contentType.startsWith("video/")) videoUrl = asset.signedUrl;
    }
  }

  console.log("[fb-publish] claim OK, posting to FB", {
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
    let permalink = r.permalinkUrl;
    if (!permalink && !isTest) {
      permalink = await getFacebookPostPermalink({
        platformPostId: r.platformPostId,
        pageAccessToken: pageToken,
      });
    }
    // markOutcome usa guard "published_platform_post_id IS NULL" per
    // non sovrascrivere un'altra run arrivata prima.
    let savedLocally = true;
    let saveWarning: string | undefined;
    try {
      const updated = await markDraftFacebookOutcome({
        draftId: input.draftId,
        organizationId: input.organizationId,
        platformPostId: r.platformPostId,
        permalinkUrl: permalink,
        isTest,
      });
      if (!updated) {
        // Caso raro: un'altra run ha vinto il write. Non duplichiamo audit.
        console.warn("[fb-publish] markOutcome returned null (concurrent write?)", {
          draftId: input.draftId,
          platformPostId: r.platformPostId,
        });
      } else {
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
      }
    } catch (saveErr) {
      // Meta ha accettato il post, ma il salvataggio locale e' fallito.
      // NON e' un fallimento di pubblicazione — e' una desincronia.
      // Fallback: proviamo un save-light (solo id/permalink, no status) in
      // modo da registrare il platformPostId e prevenire doppia pubblicazione
      // al prossimo tentativo. Audit evento dedicato per log forensico.
      savedLocally = false;
      saveWarning = saveErr instanceof Error ? saveErr.message : String(saveErr);
      console.error("[fb-publish] META OK BUT LOCAL SAVE FAILED", {
        draftId: input.draftId,
        platformPostId: r.platformPostId,
        permalink,
        saveWarning,
      });
      try {
        await markDraftFacebookOutcome({
          draftId: input.draftId,
          organizationId: input.organizationId,
          platformPostId: r.platformPostId,
          permalinkUrl: permalink,
          isTest,
          skipStatusChange: true,
          errorMessage: `Pubblicato su Facebook (${r.platformPostId}) ma salvataggio status locale fallito: ${saveWarning}`,
        });
      } catch (lightErr) {
        // Anche il save-light e' fallito: possiamo solo loggare, e segnalare
        // alla UI. L'audit event sotto conserva la prova forense.
        console.error("[fb-publish] FALLBACK SAVE-LIGHT ALSO FAILED", {
          draftId: input.draftId,
          err: lightErr instanceof Error ? lightErr.message : String(lightErr),
        });
      }
      await logAuditEvent({
        organizationId: input.organizationId,
        actorUserId: input.actorUserId ?? null,
        actorKind: input.triggeredBy === "cron" ? "system" : "user",
        action: "editorial.draft_facebook_publish_save_failed",
        target: `brand:${brand.slug}`,
        details: {
          draftId: input.draftId,
          pageId,
          platformPostId: r.platformPostId,
          permalinkUrl: permalink,
          isTest,
          saveWarning,
          triggeredBy: input.triggeredBy,
        },
      });
    }
    console.log("[fb-publish] OK", {
      draftId: input.draftId,
      platformPostId: r.platformPostId,
      isTest,
      savedLocally,
    });
    return {
      ok: true,
      platformPostId: r.platformPostId,
      permalinkUrl: permalink,
      isTest,
      savedLocally,
      ...(saveWarning ? { saveWarning } : {}),
    };
  } catch (err) {
    const code = err instanceof MetaOauthError ? String(err.status) : "0";
    const message = err instanceof Error ? err.message : "Errore Meta sconosciuto.";
    console.error("[fb-publish] FAILED", {
      draftId: input.draftId,
      brandSlug: brand.slug,
      code,
      message,
    });
    // markOutcome con errorMessage: rilascia il lock + salva errore per
    // debug UI. Il draft resta in stato approved/scheduled ma con lock
    // null e errorCode/errorMessage valorizzati → la UI lo mostra come
    // "ultima pubblicazione fallita" e consente retry manuale.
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
