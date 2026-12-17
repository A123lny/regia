"use server";

// Server actions "Genera con AI" (fal.ai).
// Due step:
//  1) generateAiPreviews(draftId): 2–4 miniature con modello veloce (schnell)
//  2) selectAiVariant(draftId, previewUrl): rigenera a qualità (flux-pro),
//     salva nel bucket come brand_media_asset e aggancia alla bozza.
//
// Preflight obbligatori: capability, kill switch AI, budget cap, provider
// media 'fal-ai' attivo con allowed_uses=['commercial'].

import { createHmac, timingSafeEqual } from "node:crypto";
import { revalidatePath } from "next/cache";
import { getSessionOrRedirect } from "@/lib/auth/session";
import { requireCapability } from "@/lib/auth/permissions";
import { logAuditEvent } from "@/lib/audit/log";
import { assertAiEnabled, AiKillSwitchError } from "@/modules/m11-admin/public";
import { assertBudgetOk, AiBudgetExceededError, logSpend } from "@/modules/m11-admin/public";
import { getContentDraft } from "@/modules/m03-editorial/public";
import { getBrandById } from "@/modules/m02-brand/public";
import {
  FAL_COST_USD,
  FAL_PREVIEW_COUNT,
  FAL_PREVIEW_MODEL,
  FAL_PROVIDER_SLUG,
  FAL_QUALITY_MODEL,
  type DraftChannelHint,
} from "@/lib/ai/fal-config";
import {
  FalApiError,
  FalConfigError,
  FalContentRejectedError,
  FalError,
  FalRateLimitError,
  FalTimeoutError,
  isFalKeyPresent,
} from "@/lib/ai/fal";
import { getActiveProviderBySlug } from "./media-providers-repo";
import { composePromptFromDraft, runFalGeneration, saveFalImageToBucket } from "./fal-generator";
import { setDraftMediaAsset } from "./media-assets-repo";
import type { MediaAsset } from "./media-assets-types";

// ────────────────────────────────────────────────────────────────────────
// Risultati pubblici
// ────────────────────────────────────────────────────────────────────────

export type AiPreviewItem = {
  // URL temporaneo fornito da fal (scade in ~1h). Il client lo mostra come
  // img src. Alla scelta, selectAiVariant rigenera a qualità (non salva le
  // anteprime non scelte).
  url: string;
  width: number;
  height: number;
  // Seed effettivamente usato da fal: salvato per permettere "Usa questa
  // alta qualita'" di RIGENERARE la stessa immagine a risoluzione maggiore
  // senza drift (fal.flux-pro con stesso seed e prompt produce il medesimo
  // frame scalato).
  seed?: number;
  // Token HMAC server-firmato: lega url + userId + draftId + ts. Serve a
  // "saveAiPreviewAsFinal" per rifiutare URL arbitrarie passate dal client
  // (SSRF hardening: anche se l'host è *.fal.*, un utente potrebbe inviare
  // la preview di un altro tenant). Il token ha TTL 1h.
  token?: string;
};

// Secret HMAC: FAL_PREVIEW_HMAC_SECRET oppure fallback a hash di FAL_KEY
// (quest'ultimo è gia' server-only + ruota con la chiave fal).
function previewHmacSecret(): string {
  const env = process.env["FAL_PREVIEW_HMAC_SECRET"];
  if (env && env.length >= 16) return env;
  const fal = process.env["FAL_KEY"] ?? "";
  return `fal-preview-${fal}`;
}
function signPreviewToken(input: {
  url: string;
  userId: string;
  draftId: string;
  issuedAt: number;
}): string {
  const payload = `${input.url}|${input.userId}|${input.draftId}|${input.issuedAt}`;
  const mac = createHmac("sha256", previewHmacSecret()).update(payload).digest("hex");
  return `${input.issuedAt.toString(36)}.${mac}`;
}
function verifyPreviewToken(input: {
  token: string;
  url: string;
  userId: string;
  draftId: string;
  maxAgeMs: number;
}): boolean {
  const parts = input.token.split(".");
  if (parts.length !== 2) return false;
  const issuedAt = parseInt(parts[0]!, 36);
  if (!Number.isFinite(issuedAt)) return false;
  const age = Date.now() - issuedAt;
  if (age < 0 || age > input.maxAgeMs) return false;
  const expected = signPreviewToken({
    url: input.url,
    userId: input.userId,
    draftId: input.draftId,
    issuedAt,
  });
  // Confronto costante-tempo.
  const a = Buffer.from(input.token);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export type AiPreviewsResult =
  | {
      ok: true;
      items: AiPreviewItem[];
      prompt: string;
      channel: DraftChannelHint;
      costUsd: number;
    }
  | { ok: false; error: string };

export type AiVariantSavedResult = { ok: true; asset: MediaAsset } | { ok: false; error: string };

// ────────────────────────────────────────────────────────────────────────
// Helper preflight: kill switch + budget + provider attivo
// ────────────────────────────────────────────────────────────────────────

function mapFalError(err: unknown): string {
  if (err instanceof FalConfigError) return err.message;
  if (err instanceof FalRateLimitError) return err.message;
  if (err instanceof FalContentRejectedError) return err.message;
  if (err instanceof FalTimeoutError) return err.message;
  if (err instanceof FalApiError) return err.message;
  if (err instanceof AiKillSwitchError) return err.message;
  if (err instanceof AiBudgetExceededError) return err.message;
  if (err instanceof Error) return err.message;
  return "Errore sconosciuto nella generazione immagine.";
}

async function preflight(
  organizationId: string,
  estimatedCostUsd: number,
): Promise<{ ok: true } | { ok: false; error: string }> {
  // Check FAL_KEY PRIMA di tutto: senza chiave non c'è nessuna integrazione,
  // il messaggio deve essere chiaro invece che guidare verso Provider media.
  if (!isFalKeyPresent()) {
    return {
      ok: false,
      error:
        "Chiave fal.ai non impostata. Chiedi all'amministratore di configurare FAL_KEY nelle variabili d'ambiente (Impostazioni → /impostazioni).",
    };
  }
  try {
    await assertAiEnabled(organizationId);
  } catch (err) {
    if (err instanceof AiKillSwitchError) return { ok: false, error: err.message };
    throw err;
  }
  try {
    await assertBudgetOk(organizationId, "fal", estimatedCostUsd);
  } catch (err) {
    if (err instanceof AiBudgetExceededError) return { ok: false, error: err.message };
    throw err;
  }
  const provider = await getActiveProviderBySlug(organizationId, FAL_PROVIDER_SLUG);
  if (!provider) {
    return {
      ok: false,
      error:
        "Provider fal.ai non attivo. Attivalo in Impostazioni → Provider media (/impostazioni/provider-media) con uso 'Commerciale'.",
    };
  }
  if (!provider.allowedUses.includes("commercial")) {
    return {
      ok: false,
      error:
        "Il provider fal.ai non ha 'Commerciale' tra gli usi consentiti. Aggiornalo in /impostazioni/provider-media.",
    };
  }
  return { ok: true };
}

/**
 * Registra una spesa fal in modo best-effort: se il log fallisce (es. DB
 * momentaneamente irraggiungibile), la generazione comunque va a buon fine
 * ma NON silenziamo l'errore: lo scriviamo a log server così l'Owner può
 * ricostruire la spesa reale dal pannello fal.ai in caso di inconsistenza.
 */
async function logSpendBestEffort(
  input: Parameters<typeof logSpend>[0],
  ctx: { draftId: string; phase: string },
): Promise<void> {
  try {
    await logSpend(input);
  } catch (err) {
    console.error("[fal] logSpend fallito — spesa reale potrebbe non essere tracciata", {
      ...ctx,
      costUsd: input.costUsd,
      err: err instanceof Error ? err.message : String(err),
    });
  }
}

/**
 * Costo cumulativo addebitato tra i retry prima dell'errore finale.
 * Base class FalError espone `possiblyCharged` + `estimatedCostUsd` per tutti
 * i sottotipi (timeout, 5xx post-accettazione, empty response, content
 * rejected post-process con NSFW, rate limit dopo retry 5xx).
 */
function possiblyChargedCost(err: unknown): number {
  if (err instanceof FalError && err.possiblyCharged) return err.estimatedCostUsd;
  return 0;
}

// ────────────────────────────────────────────────────────────────────────
// Azione 1: genera anteprime (modello veloce)
// ────────────────────────────────────────────────────────────────────────

export async function generateAiPreviews(input: {
  draftId: string;
  channel?: DraftChannelHint;
  /** Prompt custom scritto dall'utente. Se presente e non vuoto, usiamo
   * QUELLO (con aggiunta fissa di "no text/no logos"); se vuoto, auto-compose. */
  customPrompt?: string;
  /** Blocco AJ (FASE 2 round 2): se impostato, le anteprime usano il modello
   * premium della finitura scelta al formato FINAL (1080x1920 per 9:16) e
   * NUMERO DIMEZZATO (2 invece di 4) per tenere i costi ragionevoli.
   * "Usa questa" allora salva la preview URL direttamente SENZA rigenerare →
   * l'immagine finale è pixel-identica alla miniatura scelta. */
  finishKey?: "photo" | "graphic" | "standard";
}): Promise<AiPreviewsResult> {
  const session = await getSessionOrRedirect();
  requireCapability(session, "content.generate");

  const draft = await getContentDraft(input.draftId, session.organizationId);
  if (!draft) return { ok: false, error: "Bozza non trovata." };
  const brand = await getBrandById(session.organizationId, draft.brandId);
  if (!brand) return { ok: false, error: "Marchio non trovato." };

  const channel: DraftChannelHint = input.channel ?? "instagram_post";
  // Preflight copre il worst case: 3 tentativi * N immagini. Se l'utente ha
  // cap stretto (quasi esaurito), fermiamoci prima invece che addebitare N
  // retry possibilmente 5xx-5xx-5xx. Costa poco essere pessimisti qui.
  const MAX_ATTEMPTS = 3;
  // Se finishKey è presente, usiamo il modello premium a count 2.
  // Se no, flux/schnell a count FAL_PREVIEW_COUNT (4).
  const { FAL_FINISH_MODEL_BY_KEY, FAL_FINISH_COST_BY_KEY } = await import("@/lib/ai/fal-config");
  const premiumPreview = input.finishKey !== undefined;
  const previewModelId = premiumPreview
    ? FAL_FINISH_MODEL_BY_KEY[input.finishKey!]
    : FAL_PREVIEW_MODEL;
  const previewPerImageCost = premiumPreview
    ? FAL_FINISH_COST_BY_KEY[input.finishKey!]
    : FAL_COST_USD[FAL_PREVIEW_MODEL];
  const previewCount = premiumPreview ? 2 : FAL_PREVIEW_COUNT;
  const estimatedCost = previewPerImageCost * previewCount * MAX_ATTEMPTS;

  const pre = await preflight(session.organizationId, estimatedCost);
  if (!pre.ok) return pre;

  const auto = await composePromptFromDraft({
    organizationId: session.organizationId,
    brandId: brand.id,
    draftThemeInput: draft.themeInput,
    draftGeneratedText: draft.generatedText,
    channel,
  });
  // Rispetta prompt utente se non vuoto: aggiunge solo i vincoli negativi
  // fissi (no text / no logos) che fal.ai gradisce per evitare watermark.
  const userPrompt = (input.customPrompt ?? "").trim();
  // Strip punteggiatura finale per evitare "logos.. No text" doppio punto.
  const userPromptNoFinalPunct = userPrompt.replace(/[.!?;:,\s]+$/u, "");
  const prompt = userPromptNoFinalPunct
    ? `${userPromptNoFinalPunct}. No text, no letters, no words, no logos, no signage, no watermark.`
    : auto.prompt;
  const { loraUrl } = auto;

  // Scelta size:
  //  - premiumPreview: usa FINAL size (es. 1080x1920 per 9:16). Le anteprime
  //    SONO già pronte per essere usate come variante finale.
  //  - schnell: usa PREVIEW size (768x1344 per 9:16), piu' veloce/economico.
  const { FAL_SIZE_FINAL_BY_CHANNEL } = await import("@/lib/ai/fal-config");
  const size = premiumPreview ? FAL_SIZE_FINAL_BY_CHANNEL[channel] : auto.size;

  // Se il brand ha un LoRA addestrato, in modalità schnell usiamo flux-lora
  // (la finitura premium ha priorita' sul LoRA).
  const previewModel = premiumPreview
    ? previewModelId
    : loraUrl && loraUrl.length > 0
      ? "fal-ai/flux-lora"
      : FAL_PREVIEW_MODEL;

  let result: Awaited<ReturnType<typeof runFalGeneration>>;
  let effectiveModel = previewModel;
  let fallbackUsed = false;
  try {
    // Modelli premium (FLUX.2 pro, Nano Banana 2, Imagen 4) possono
    // ignorare num_images e ritornarne solo 1. Soluzione: 2 chiamate in
    // parallelo con seed esplicitamente diversi. Costo totale uguale a
    // num_images=2 ma garantisce 2 immagini distinte.
    if (premiumPreview && previewCount >= 2) {
      const results = await Promise.all([
        runFalGeneration({
          modelId: previewModel,
          prompt,
          size,
          numImages: 1,
          seed: Math.floor(Math.random() * 2_147_483_647),
        }),
        runFalGeneration({
          modelId: previewModel,
          prompt,
          size,
          numImages: 1,
          seed: Math.floor(Math.random() * 2_147_483_647),
        }),
      ]);
      // Merge: unisco images, sommo cost+latency, prendo primo seed non null.
      const mergedImages = results.flatMap((r) => r.images);
      const firstSeed = results.find((r) => r.seed !== undefined)?.seed;
      result = {
        images: mergedImages,
        modelId: previewModel,
        estimatedCostUsd:
          results.reduce((acc, r) => acc + r.estimatedCostUsd, 0),
        latencyMs: Math.max(...results.map((r) => r.latencyMs)),
        ...(firstSeed !== undefined && { seed: firstSeed }),
      };
      console.log("[fal] premium previews via 2 parallel calls", {
        modelId: previewModel,
        images: mergedImages.length,
        totalCostUsd: result.estimatedCostUsd,
      });
    } else {
      result = await runFalGeneration({
        modelId: previewModel,
        prompt,
        size,
        numImages: previewCount,
        ...(loraUrl && !premiumPreview ? { loraUrl } : {}),
      });
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const status = (err as { status?: number })?.status;
    // Strict check: solo 404 letterale "Application not found" (fal usa
    // questa stringa quando l'endpoint ID non esiste). Niente match su
    // /Application/ generico (catturerebbe "ApplicationStateError"), niente
    // match sul solo "not found" (catturerebbe NSFW "image not found" o
    // "request_id not found").
    const strictApplicationNotFound =
      status === 404 && /application not found/i.test(msg);
    const firstChargedCost = possiblyChargedCost(err);
    // SEMPRE log del primo tentativo se possiblyCharged, prima di decidere
    // fallback: evita bypass dello spend-cap in caso di 5xx post-accettazione
    // seguito da un fallback che succede.
    if (firstChargedCost > 0) {
      await logSpendBestEffort(
        {
          organizationId: session.organizationId,
          brandId: brand.id,
          category: "fal",
          action: "media.ai_previews_errored_possibly_charged",
          costUsd: firstChargedCost,
          tokensIn: 0,
          tokensOut: 0,
          targetType: "draft",
          targetId: input.draftId,
        },
        { draftId: input.draftId, phase: "previews-error-primary" },
      );
    }
    // Fallback SOLO se:
    //  - era un premium preview
    //  - era strict application-not-found (endpoint ID sbagliato)
    //  - NON era possiblyCharged (se fal ha gia' addebitato, il modello
    //    esisteva: rifallo con un altro significa doppio addebito senza motivo)
    if (premiumPreview && strictApplicationNotFound && firstChargedCost === 0) {
      console.warn("[fal] premium model not found, fallback to flux-pro/v1.1", {
        attempted: previewModel,
        msg,
        status,
      });
      // Ri-esegui il preflight: siamo per un modello diverso, il kill
      // switch potrebbe essere scattato nel frattempo. Costa poco.
      const prePost = await preflight(session.organizationId, estimatedCost);
      if (!prePost.ok) return prePost;
      try {
        effectiveModel = "fal-ai/flux-pro/v1.1";
        fallbackUsed = true;
        // Fallback: anche qui 2 chiamate parallele per sicurezza.
        const fbResults = await Promise.all([
          runFalGeneration({
            modelId: effectiveModel,
            prompt,
            size,
            numImages: 1,
            seed: Math.floor(Math.random() * 2_147_483_647),
          }),
          runFalGeneration({
            modelId: effectiveModel,
            prompt,
            size,
            numImages: 1,
            seed: Math.floor(Math.random() * 2_147_483_647),
          }),
        ]);
        const fbMerged = fbResults.flatMap((r) => r.images);
        const fbFirstSeed = fbResults.find((r) => r.seed !== undefined)?.seed;
        result = {
          images: fbMerged,
          modelId: effectiveModel,
          estimatedCostUsd: fbResults.reduce((acc, r) => acc + r.estimatedCostUsd, 0),
          latencyMs: Math.max(...fbResults.map((r) => r.latencyMs)),
          ...(fbFirstSeed !== undefined && { seed: fbFirstSeed }),
        };
      } catch (fallbackErr) {
        console.error("[fal] generateAiPreviews fallback failed", {
          draftId: input.draftId,
          brandSlug: brand.slug,
          err: fallbackErr instanceof Error ? fallbackErr.message : String(fallbackErr),
        });
        const chargedCost = possiblyChargedCost(fallbackErr);
        if (chargedCost > 0) {
          await logSpendBestEffort(
            {
              organizationId: session.organizationId,
              brandId: brand.id,
              category: "fal",
              action: "media.ai_previews_errored_possibly_charged",
              costUsd: chargedCost,
              tokensIn: 0,
              tokensOut: 0,
              targetType: "draft",
              targetId: input.draftId,
            },
            { draftId: input.draftId, phase: "previews-fallback-error" },
          );
        }
        return {
          ok: false,
          error: `Modello premium "${previewModel}" non disponibile su fal.ai e il ripiego FLUX è fallito: ${mapFalError(fallbackErr)}`,
        };
      }
    } else {
      console.error("[fal] generateAiPreviews failed", {
        draftId: input.draftId,
        brandSlug: brand.slug,
        err: msg,
        status,
      });
      return { ok: false, error: mapFalError(err) };
    }
  }

  // Log spesa + audit SUBITO dopo il round-trip fal: anche se l'anteprima è
  // stata rifiutata o il caller aborta, fal ha comunque consumato credito.
  // Best-effort: se il DB fallisce, non blocchiamo l'utente ma scriviamo a log.
  await logSpendBestEffort(
    {
      organizationId: session.organizationId,
      brandId: brand.id,
      category: "fal",
      action: "media.ai_previews_generated",
      costUsd: result.estimatedCostUsd,
      tokensIn: 0,
      tokensOut: 0,
      targetType: "draft",
      targetId: input.draftId,
    },
    { draftId: input.draftId, phase: "previews" },
  );
  await logAuditEvent({
    organizationId: session.organizationId,
    actorUserId: session.userId,
    actorKind: "user",
    action: "media.ai_previews_generated",
    target: `draft:${input.draftId}`,
    details: {
      provider: "fal.ai",
      model: effectiveModel,
      channel,
      count: result.images.length,
      costUsd: result.estimatedCostUsd,
      latencyMs: result.latencyMs,
      premiumPreview,
      ...(premiumPreview && { finishKey: input.finishKey }),
      ...(fallbackUsed && { fallback: true, attemptedModel: previewModel }),
      sizePx: `${size.width}x${size.height}`,
    },
  });

  return {
    ok: true,
    // fal ritorna UN seed per request (non per immagine). Alla scelta
    // "Usa questa" lo usiamo per rigenerare in alta risoluzione con stesso
    // frame base. Se fal non lo ritorna, lascialo undefined.
    items: result.images.map((im) => ({
      url: im.url,
      width: im.width,
      height: im.height,
      ...(result.seed !== undefined && { seed: result.seed }),
      // HMAC-bind url + user + draft al momento della generazione.
      // Senza questo token, saveAiPreviewAsFinal rifiuta la URL.
      token: signPreviewToken({
        url: im.url,
        userId: session.userId,
        draftId: input.draftId,
        issuedAt: Date.now(),
      }),
    })),
    prompt,
    channel,
    costUsd: result.estimatedCostUsd,
  };
}

// ────────────────────────────────────────────────────────────────────────
// Azione 2bis (FASE 2 round 2): SALVA UNA PREVIEW GIA' GENERATA.
// Usato quando le anteprime sono state prodotte con finishKey (modello
// premium a 1080x1920): la preview URL È GIA' l'immagine finale — basta
// scaricarla dal CDN fal, salvarla su bucket e allegarla alla bozza.
// Zero nuovo addebito fal.
// ────────────────────────────────────────────────────────────────────────
export async function saveAiPreviewAsFinal(input: {
  draftId: string;
  previewUrl: string;
  previewToken: string;
  finishKey: "photo" | "graphic" | "standard";
  channel: DraftChannelHint;
  prompt: string;
}): Promise<AiVariantSavedResult> {
  const session = await getSessionOrRedirect();
  requireCapability(session, "content.generate");

  const draft = await getContentDraft(input.draftId, session.organizationId);
  if (!draft) return { ok: false, error: "Bozza non trovata." };
  const brand = await getBrandById(session.organizationId, draft.brandId);
  if (!brand) return { ok: false, error: "Marchio non trovato." };

  // Preflight completo (kill switch + budget 0 + provider + allowedUses).
  // Preflight con cost 0 è leggero ma applica tutti i gate (parita'
  // sibling-path con generateAndSaveAiVariant).
  const pre = await preflight(session.organizationId, 0);
  if (!pre.ok) return pre;

  const { FAL_FINISH_MODEL_BY_KEY } = await import("@/lib/ai/fal-config");
  const modelUsed = FAL_FINISH_MODEL_BY_KEY[input.finishKey];

  // Host allowlist (difesa in profondita', anche con token valido).
  try {
    const u = new URL(input.previewUrl);
    const host = u.host.toLowerCase();
    const allowed =
      host.endsWith(".fal.media") || host.endsWith(".fal.run") || host.endsWith(".fal.ai");
    if (!allowed) {
      return { ok: false, error: `Host non autorizzato per la preview: ${host}.` };
    }
  } catch {
    return { ok: false, error: "URL preview non valida." };
  }

  // HMAC check: la URL + userId + draftId + ts deve essere stata firmata
  // da generateAiPreviews nella stessa sessione, entro 1h. Senza questo
  // un utente autorizzato alla bozza potrebbe passare URL arbitrarie
  // (anche di altri tenant) scaricandole nel proprio bucket.
  const tokenOk = verifyPreviewToken({
    token: input.previewToken,
    url: input.previewUrl,
    userId: session.userId,
    draftId: input.draftId,
    maxAgeMs: 60 * 60 * 1000,
  });
  if (!tokenOk) {
    return {
      ok: false,
      error: "Token preview non valido o scaduto. Rigenera le anteprime.",
    };
  }

  console.log("[fal save-preview] start", {
    draftId: input.draftId,
    brandSlug: brand.slug,
    brandId: brand.id,
    finishKey: input.finishKey,
    previewUrlHost: new URL(input.previewUrl).host,
    userId: session.userId,
    orgId: session.organizationId,
  });
  let asset;
  try {
    asset = await saveFalImageToBucket({
      imageUrl: input.previewUrl,
      organizationId: session.organizationId,
      brandId: brand.id,
      caption: `[AI] ${draft.themeInput.slice(0, 120)}`,
      tags: ["ai-generated", "fal-ai", modelUsed.split("/").pop() ?? "premium", "preview-as-final"],
      uploadedBy: session.userId,
      contentType: "image/jpeg",
    });
    console.log("[fal save-preview] bucket + insert OK", {
      draftId: input.draftId,
      assetId: asset.id,
      sizeBytes: asset.sizeBytes,
      storagePath: asset.storagePath,
    });
    // CRITICAL: setDraftMediaAsset ritorna false se la bozza non viene
    // trovata (tenant mismatch, bozza archiviata/eliminata). Prima
    // ignoravamo il risultato e ritornavamo ok=true anche quando il
    // collegamento NON era stato fatto.
    const attached = await setDraftMediaAsset(
      session.organizationId,
      input.draftId,
      asset.id,
    );
    if (!attached) {
      throw new Error(
        `L'immagine è stata salvata in Libreria (asset ${asset.id}) ma NON è stata collegata alla bozza (${input.draftId}): la bozza potrebbe essere stata archiviata o pubblicata.`,
      );
    }
    console.log("[fal save-preview] attach update returned attached=true", {
      draftId: input.draftId,
      assetId: asset.id,
    });
    // HARD SELF-CHECK: ri-leggi la bozza dal DB e verifica che
    // media_asset_id sia EFFETTIVAMENTE quello nuovo. Serve a catturare
    // trigger / RLS policy che silenziosamente annulla l'update
    // (sintomo prod: UI diceva "allegata" ma reload mostrava vecchio
    // allegato, e in Libreria l'immagine non compariva).
    const freshDraft = await getContentDraft(input.draftId, session.organizationId);
    if (!freshDraft) {
      throw new Error(
        `L'immagine è stata salvata ma dopo l'update la bozza (${input.draftId}) non è più leggibile. Riporta questo errore all'Owner.`,
      );
    }
    if (freshDraft.mediaAssetId !== asset.id) {
      throw new Error(
        `L'immagine è stata salvata (asset ${asset.id}) ma la bozza (${input.draftId}) risulta ancora con media_asset_id=${freshDraft.mediaAssetId ?? "NULL"}. C'è un trigger/RLS/altro update concorrente che ha annullato il collegamento. Riprova dalla bozza aggiornata.`,
      );
    }
    console.log("[fal save-preview] self-check OK: draft.media_asset_id == asset.id", {
      draftId: input.draftId,
      assetId: asset.id,
    });
  } catch (err) {
    console.error("[fal] saveAiPreviewAsFinal: save/attach failed", {
      draftId: input.draftId,
      brandSlug: brand.slug,
      err: err instanceof Error ? err.message : String(err),
      stack: err instanceof Error ? err.stack?.slice(0, 500) : undefined,
    });
    return { ok: false, error: mapFalError(err) };
  }

  await logAuditEvent({
    organizationId: session.organizationId,
    actorUserId: session.userId,
    actorKind: "user",
    action: "media.ai_variant_saved",
    target: `draft:${input.draftId}`,
    details: {
      provider: "fal.ai",
      model: modelUsed,
      finish: input.finishKey,
      channel: input.channel,
      assetId: asset.id,
      // Nessuna rigenerazione: il costo è stato pagato quando sono state
      // generate le anteprime premium. Qui l'addebito aggiuntivo è zero.
      costUsd: 0,
      note: "Preview premium salvata come finale (nessun nuovo addebito).",
    },
  });

  revalidatePath(`/contenuti/${brand.slug}/${input.draftId}`);
  revalidatePath(`/marchi/${brand.slug}/media`);
  return { ok: true, asset };
}

// ────────────────────────────────────────────────────────────────────────
// Azione 2: variante finale (modello di qualità) → bucket + attach
// ────────────────────────────────────────────────────────────────────────

export async function generateAndSaveAiVariant(input: {
  draftId: string;
  prompt: string;
  channel: DraftChannelHint;
  // Seed della variante preferita (opzionale): se fal lo onora, l'immagine
  // finale sarà coerente con la miniatura scelta. Al primo giro lo omettiamo.
  seed?: number;
  // Blocco AH (FASE 2): finitura selezionata dall'utente. Determina il modello
  // premium da usare. Se omesso, usa il default (foto realistica = Imagen 4
  // Ultra).
  finishKey?: "photo" | "graphic" | "standard";
}): Promise<AiVariantSavedResult> {
  const session = await getSessionOrRedirect();
  requireCapability(session, "content.generate");

  const draft = await getContentDraft(input.draftId, session.organizationId);
  if (!draft) return { ok: false, error: "Bozza non trovata." };
  const brand = await getBrandById(session.organizationId, draft.brandId);
  if (!brand) return { ok: false, error: "Marchio non trovato." };

  // generateAndSaveAiVariant riceve GIÀ il prompt (quello della preview
  // che l'utente ha scelto). Usa la size FINAL (es. 1080x1920 per story)
  // invece di quella PREVIEW (768x1344): l'immagine salvata è alta
  // risoluzione, adatta a post / print leggibile.
  const {
    FAL_SIZE_FINAL_BY_CHANNEL,
    FAL_FINISH_MODEL_BY_KEY,
    FAL_FINISH_COST_BY_KEY,
    FAL_FINISH_DEFAULT,
  } = await import("@/lib/ai/fal-config");
  const size = FAL_SIZE_FINAL_BY_CHANNEL[input.channel];

  // Se il brand ha un LoRA addestrato, la variante finale deve usarlo
  // (le anteprime l'hanno già usato se presente). Leggiamo direttamente
  // dal brand kit per evitare parametri in più nell'API client.
  const { getBrandKitWithLists } = await import("@/modules/m02-brand/public");
  const bundle = await getBrandKitWithLists(brand.id);
  const loraUrl = bundle?.kit.loraModelUrl ?? null;
  // Scelta modello premium (FASE 2):
  //  - LoRA brand presente → flux-lora (preserva stile addestrato, ignora finish)
  //  - altrimenti: modello della finitura scelta (Imagen 4 Ultra / Nano Banana 2 / FLUX.2 pro)
  const finish = input.finishKey ?? FAL_FINISH_DEFAULT;
  const qualityModel = loraUrl ? "fal-ai/flux-lora" : FAL_FINISH_MODEL_BY_KEY[finish];
  const perImageCost = loraUrl ? FAL_COST_USD["fal-ai/flux-lora"] : FAL_FINISH_COST_BY_KEY[finish];
  // Preflight worst case: 3 tentativi (vedi nota su generateAiPreviews).
  const estimatedCost = perImageCost * 3;
  const pre = await preflight(session.organizationId, estimatedCost);
  if (!pre.ok) return pre;

  // Step A: chiamata fal. Se arriva qui, fal ha già fatto il lavoro (e
  // addebitato). Da qui in poi dobbiamo loggare la spesa anche se il
  // salvataggio nel bucket fallisce.
  let result: Awaited<ReturnType<typeof runFalGeneration>>;
  try {
    result = await runFalGeneration({
      modelId: qualityModel,
      prompt: input.prompt.slice(0, 2000),
      size,
      numImages: 1,
      // Seed della variante scelta: produce lo stesso frame a risoluzione
      // maggiore. Se non c'e' (fal non ritorno' seed sulla preview), generera'
      // un'immagine coerente ma non identica.
      ...(input.seed !== undefined && { seed: input.seed }),
      ...(loraUrl ? { loraUrl } : {}),
    });
  } catch (err) {
    console.error("[fal] generateAndSaveAiVariant: fal call failed", {
      draftId: input.draftId,
      brandSlug: brand.slug,
      err: err instanceof Error ? err.message : String(err),
    });
    // Stesso pattern di generateAiPreviews: loggo lo spent su timeout/5xx post-call.
    const chargedCost = possiblyChargedCost(err);
    if (chargedCost > 0) {
      await logSpendBestEffort(
        {
          organizationId: session.organizationId,
          brandId: brand.id,
          category: "fal",
          action: "media.ai_variant_errored_possibly_charged",
          costUsd: chargedCost,
          tokensIn: 0,
          tokensOut: 0,
          targetType: "draft",
          targetId: input.draftId,
        },
        { draftId: input.draftId, phase: "variant-error" },
      );
    }
    return { ok: false, error: mapFalError(err) };
  }

  const image = result.images[0];
  // Log spesa SUBITO: la call è andata a buon fine, fal ha addebitato.
  // Facciamolo prima di scaricare l'immagine, caricarla nel bucket, attaccarla
  // alla bozza: se qualsiasi di quei passi fallisce, la spesa è comunque
  // registrata e non c'è spend-cap bypass.
  await logSpendBestEffort(
    {
      organizationId: session.organizationId,
      brandId: brand.id,
      category: "fal",
      action: "media.ai_variant_generated",
      costUsd: result.estimatedCostUsd,
      tokensIn: 0,
      tokensOut: 0,
      targetType: "draft",
      targetId: input.draftId,
    },
    { draftId: input.draftId, phase: "variant-generated" },
  );

  if (!image) {
    return { ok: false, error: "fal.ai non ha restituito l'immagine finale. Riprova." };
  }

  // Step B: salvataggio in bucket + attach. Se fallisce, la spesa è già
  // registrata ma l'asset no.
  let asset;
  try {
    asset = await saveFalImageToBucket({
      imageUrl: image.url,
      organizationId: session.organizationId,
      brandId: brand.id,
      caption: `[AI] ${draft.themeInput.slice(0, 120)}`,
      tags: ["ai-generated", "fal-ai", qualityModel.split("/").pop() ?? "flux"],
      uploadedBy: session.userId,
      contentType: image.contentType,
    });
    await setDraftMediaAsset(session.organizationId, input.draftId, asset.id);
  } catch (err) {
    console.error("[fal] generateAndSaveAiVariant: save/attach failed (fal already charged)", {
      draftId: input.draftId,
      brandSlug: brand.slug,
      err: err instanceof Error ? err.message : String(err),
    });
    return { ok: false, error: mapFalError(err) };
  }

  await logAuditEvent({
    organizationId: session.organizationId,
    actorUserId: session.userId,
    actorKind: "user",
    action: "media.ai_variant_saved",
    target: `draft:${input.draftId}`,
    details: {
      provider: "fal.ai",
      model: qualityModel,
      finish,
      channel: input.channel,
      assetId: asset.id,
      sizePx: `${size.width}x${size.height}`,
      costUsd: result.estimatedCostUsd,
      latencyMs: result.latencyMs,
    },
  });

  revalidatePath(`/contenuti/${brand.slug}/${input.draftId}`);
  revalidatePath(`/marchi/${brand.slug}/media`);
  return { ok: true, asset };
}

// ────────────────────────────────────────────────────────────────────────
// "Modifica foto" - FLUX.1 Kontext (image-editing).
// Prende un'immagine esistente dalla Libreria + istruzioni testuali in
// inglese e produce una nuova immagine modificata (es. "replace background
// with cozy restaurant interior"). Costa ~$0.04 per immagine.
// Salva il risultato come NUOVO asset (non sostituisce l'originale).
// ────────────────────────────────────────────────────────────────────────

const FLUX_KONTEXT_MODEL = "fal-ai/flux-pro/kontext";
const FLUX_KONTEXT_COST_USD = 0.04;

export type EditImageResult = { ok: true; asset: MediaAsset } | { ok: false; error: string };

export async function editMediaAssetWithKontextAction(input: {
  assetId: string;
  editPrompt: string;
}): Promise<EditImageResult> {
  const session = await getSessionOrRedirect();
  try {
    requireCapability(session, "content.generate");
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Non autorizzato." };
  }

  const rawPrompt = input.editPrompt.trim();
  if (rawPrompt.length < 3 || rawPrompt.length > 1000) {
    return { ok: false, error: "Istruzione di modifica non valida (3-1000 caratteri)." };
  }

  const { getMediaAssetById } = await import("./media-assets-repo");
  const asset = await getMediaAssetById(session.organizationId, input.assetId);
  if (!asset) return { ok: false, error: "Immagine non trovata." };

  const pre = await preflight(session.organizationId, FLUX_KONTEXT_COST_USD);
  if (!pre.ok) return pre;

  // Traduci italiano -> inglese via Gemini (costo trascurabile, ~$0.0001).
  // FLUX Kontext capisce meglio prompt in inglese. Se il prompt sembra
  // gia' in inglese (nessuna parola italiana comune), salta la traduzione.
  const looksItalian =
    /\b(il|la|un|una|con|senza|dentro|sopra|sotto|cambia|sfoc|sfond|aggiungi|rimuovi|togli|metti|rendi|trasforma|sostituisci)\b/i.test(
      rawPrompt,
    );
  let prompt = rawPrompt;
  if (looksItalian) {
    try {
      const { generateText } = await import("@/lib/ai/gemini");
      const r = await generateText({
        systemPrompt:
          "Translate the user's Italian image-editing instruction into concise ENGLISH suitable for a FLUX.1 Kontext image editing model. Output ONLY the English instruction, no preamble, no quotes, max 300 characters.",
        userMessage: rawPrompt.slice(0, 1000),
        maxTokens: 200,
        responseMimeType: "text/plain",
      });
      const translated = r.text.trim().replace(/^["']+|["']+$/g, "");
      if (translated.length >= 3 && translated.length <= 1000) {
        prompt = translated;
      }
    } catch {
      // Fallback: usa il prompt italiano originale (FLUX Kontext ha un
      // multilingual encoder che capisce italiano in modo approssimativo).
    }
  }

  // FLUX Kontext accetta qualsiasi URL raggiungibile come image_url. L'asset
  // ha già un signed URL valido (24h) dal bucket content-media.
  const { fal } = await import("@fal-ai/client");
  type KontextOutput = {
    images?: Array<{ url?: string; width?: number; height?: number; content_type?: string }>;
    has_nsfw_concepts?: boolean[];
  };
  let out: KontextOutput;
  try {
    const result = await Promise.race([
      fal.subscribe(FLUX_KONTEXT_MODEL, {
        input: { prompt, image_url: asset.signedUrl },
        logs: false,
      }),
      new Promise((_, reject) => setTimeout(() => reject(new Error("fal timeout")), 90_000)),
    ]);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    out = ((result as any)?.data ?? result) as KontextOutput;
  } catch (err) {
    console.error("[fal] FLUX Kontext edit failed", {
      assetId: asset.id,
      err: err instanceof Error ? err.message : String(err),
    });
    // Possibly charged se fal ha accettato la richiesta: timeout e 5xx post-acceptance.
    await logSpendBestEffort(
      {
        organizationId: session.organizationId,
        brandId: asset.brandId,
        category: "fal",
        action: "media.kontext_edit_errored_possibly_charged",
        costUsd: FLUX_KONTEXT_COST_USD,
        tokensIn: 0,
        tokensOut: 0,
        targetType: "brand",
        targetId: asset.brandId,
      },
      { draftId: "-", phase: "kontext-edit-error" },
    );
    return {
      ok: false,
      error: `Modifica foto fallita: ${err instanceof Error ? err.message : "errore"}`,
    };
  }
  const imageUrl = out.images?.[0]?.url;
  if (!imageUrl) {
    await logSpendBestEffort(
      {
        organizationId: session.organizationId,
        brandId: asset.brandId,
        category: "fal",
        action: "media.kontext_edit_empty_charged",
        costUsd: FLUX_KONTEXT_COST_USD,
        tokensIn: 0,
        tokensOut: 0,
        targetType: "brand",
        targetId: asset.brandId,
      },
      { draftId: "-", phase: "kontext-edit-empty" },
    );
    const nsfw = (out.has_nsfw_concepts ?? []).some(Boolean);
    return {
      ok: false,
      error: nsfw
        ? "Modifica rifiutata dai filtri di sicurezza fal.ai. Prova con un prompt diverso."
        : "fal.ai non ha restituito l'immagine modificata.",
    };
  }

  // Logga la spesa PRIMA dell'upload (sibling-path parity): fal ha gia addebitato.
  await logSpendBestEffort(
    {
      organizationId: session.organizationId,
      brandId: asset.brandId,
      category: "fal",
      action: "media.kontext_edit_saved",
      costUsd: FLUX_KONTEXT_COST_USD,
      tokensIn: 0,
      tokensOut: 0,
      targetType: "brand",
      targetId: asset.brandId,
    },
    { draftId: "-", phase: "kontext-edit-ok" },
  );

  let newAsset: MediaAsset;
  try {
    newAsset = await saveFalImageToBucket({
      imageUrl,
      organizationId: session.organizationId,
      brandId: asset.brandId,
      // Caption usa SEMPRE il prompt ITALIANO scritto dall'utente, non
      // la traduzione inglese inviata al modello. Prima si vedeva
      // "[FLUX Kontext] Remove the snow..." quando l'utente aveva scritto
      // "Rimuovi la neve...".
      caption: `[Modifica AI] ${rawPrompt.slice(0, 100)}`,
      tags: [...asset.tags, "ai-edited"].slice(0, 20),
      uploadedBy: session.userId,
      contentType: out.images?.[0]?.content_type ?? "image/jpeg",
    });
  } catch (err) {
    console.error("[fal] Kontext: save to bucket failed (fal already charged)", {
      assetId: asset.id,
      err: err instanceof Error ? err.message : String(err),
    });
    return {
      ok: false,
      error: `Modifica generata ma non salvata: ${err instanceof Error ? err.message : "errore"}`,
    };
  }

  await logAuditEvent({
    organizationId: session.organizationId,
    actorUserId: session.userId,
    actorKind: "user",
    action: "media.kontext_edit_saved",
    target: `media:${newAsset.id}`,
    details: {
      sourceAssetId: asset.id,
      brandId: asset.brandId,
      promptLen: prompt.length,
      costUsd: FLUX_KONTEXT_COST_USD,
    },
  });

  return { ok: true, asset: newAsset };
}
