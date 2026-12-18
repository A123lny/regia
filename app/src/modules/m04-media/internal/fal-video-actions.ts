"use server";

// Server actions fal.ai video image-to-video.
// 1) startFalVideoAction({draftId}) → avvia job queue, salva row, ritorna jobId
// 2) getFalVideoJobStatusAction({jobId}) → polling: se completato, scarica
//    il video, salva in bucket come brand_media_asset, allega alla bozza.

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { getSessionOrRedirect } from "@/lib/auth/session";
import { requireCapability } from "@/lib/auth/permissions";
import { logAuditEvent } from "@/lib/audit/log";
import {
  assertAiEnabled,
  AiKillSwitchError,
  assertBudgetOk,
  AiBudgetExceededError,
  logSpend,
} from "@/modules/m11-admin/public";
import { getBrandById } from "@/modules/m02-brand/public";
import { getContentDraft } from "@/modules/m03-editorial/public";
import { getAdminClient } from "@/lib/db/admin";
import { getMediaAssetById } from "./media-assets-repo";
import { insertMediaAsset, setDraftMediaAsset } from "./media-assets-repo";
import { getActiveProviderBySlug } from "./media-providers-repo";
import { insertFalVideoJob, getFalVideoJobById } from "./fal-video-repo";
import { completeFalVideoJob } from "./fal-video-core";
import { submitVideoJob } from "@/lib/ai/fal-video";
import {
  FAL_VIDEO_MODEL,
  FAL_VIDEO_COST_USD,
  FAL_VIDEO_COST_PER_SECOND_USD,
  FAL_VIDEO_MODEL_BY_KEY,
  FAL_PROVIDER_SLUG,
  type FalVideoModelId,
} from "@/lib/ai/fal-config";
import { FalConfigError, FalApiError, FalRateLimitError, isFalKeyPresent } from "@/lib/ai/fal";

const BUCKET = "content-media";

export type StartVideoResult =
  { ok: true; jobId: string; requestId: string } | { ok: false; error: string };

export type VideoStatusResult =
  | {
      ok: true;
      jobId: string;
      status: "queued" | "in_progress" | "succeeded" | "failed";
      outputUrl: string | null;
      assetId: string | null;
      errorMessage: string | null;
    }
  | { ok: false; error: string };

function mapErr(err: unknown): string {
  if (err instanceof FalConfigError) return err.message;
  if (err instanceof FalRateLimitError) return err.message;
  if (err instanceof FalApiError) return err.message;
  if (err instanceof AiKillSwitchError) return err.message;
  if (err instanceof AiBudgetExceededError) return err.message;
  if (err instanceof Error) return err.message;
  return "Errore sconosciuto.";
}

async function preflight(
  organizationId: string,
  estimatedCost: number,
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!isFalKeyPresent()) {
    return {
      ok: false,
      error: "Chiave fal.ai non impostata (FAL_KEY).",
    };
  }
  try {
    await assertAiEnabled(organizationId);
  } catch (err) {
    if (err instanceof AiKillSwitchError) return { ok: false, error: err.message };
    throw err;
  }
  try {
    await assertBudgetOk(organizationId, "fal", estimatedCost);
  } catch (err) {
    if (err instanceof AiBudgetExceededError) return { ok: false, error: err.message };
    throw err;
  }
  const provider = await getActiveProviderBySlug(organizationId, FAL_PROVIDER_SLUG);
  if (!provider) {
    return {
      ok: false,
      error: "Provider fal.ai non attivo (Impostazioni → Provider media).",
    };
  }
  if (!provider.allowedUses.includes("commercial")) {
    return {
      ok: false,
      error: "Il provider fal.ai non ha 'Commerciale' tra gli usi consentiti.",
    };
  }
  return { ok: true };
}

// ────────────────────────────────────────────────────────────────────────
// Suggerisci prompt animazione via Gemini. Blocco AA.
// Input: draftId. Il server legge testo bozza + (se presente) immagine
// allegata e chiede a Gemini UNA scena semplice + UN movimento di camera.
// Evita gesti tecnici delle mani con attrezzi (rendering pessimo di Kling).
// ────────────────────────────────────────────────────────────────────────

export type SuggestVideoPromptResult = { ok: true; prompt: string } | { ok: false; error: string };

export async function suggestFalVideoPromptAction(input: {
  draftId: string;
}): Promise<SuggestVideoPromptResult> {
  const session = await getSessionOrRedirect();
  try {
    requireCapability(session, "content.generate");
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Non autorizzato." };
  }

  const draft = await getContentDraft(input.draftId, session.organizationId);
  if (!draft) return { ok: false, error: "Bozza non trovata." };
  const brand = await getBrandById(session.organizationId, draft.brandId);
  if (!brand) return { ok: false, error: "Marchio non trovato." };

  try {
    await assertBudgetOk(session.organizationId, "gemini", 0.0005);
  } catch (err) {
    if (err instanceof AiBudgetExceededError) return { ok: false, error: err.message };
    return { ok: false, error: "Verifica budget fallita." };
  }

  const draftText = (draft.generatedText || draft.themeInput || "").replace(/\s+/g, " ").trim();
  const brandHint = /eni|carburant|stazione.*servizio|benzin|officina|meccanic|gommist/.test(
    (brand.slug + " " + brand.displayName).toLowerCase(),
  )
    ? "Il marchio è una stazione di servizio carburante o officina meccanica: NON mostrare treni, binari, ferrovie."
    : "";

  try {
    const { generateText } = await import("@/lib/ai/gemini");
    const r = await generateText({
      systemPrompt:
        "Sei un video director che scrive prompt per Google Veo 3.1 (image-to-video o " +
        "text-to-video, 8 secondi, AUDIO INCLUSO). " +
        "Scrivi UNA scena unica e leggibile in italiano, max 400 caratteri. Regole:\n" +
        "- UNA scena di 8 secondi, non multi-scena.\n" +
        "- UN soggetto principale (oggetto o persona).\n" +
        "- UN movimento di camera chiaro (orbita lenta, zoom in lento, carrello laterale, dolly).\n" +
        "- UN'atmosfera (luce, mood).\n" +
        '- DESCRIVI il SUONO AMBIENTALE con UNA frase breve (es. "rumore dell\'avvitatore in lontananza", ' +
        '"pioggia leggera sul tetto", "gocce sul metallo", "motore che si accende piano", "chiacchiericcio di bar"). ' +
        "Niente dialoghi, niente musica.\n" +
        "- NIENTE gesti tecnici delle mani con attrezzi (i modelli li rendono male).\n" +
        "- NIENTE testi sovrimpressi, loghi, scritte, insegne, dettagli inventati (orari, prezzi, nomi).\n" +
        "- NIENTE marchi reali: auto, moto, elettrodomestici, prodotti devono essere GENERICI. " +
        "Non scrivere ne' suggerire marchi noti (BMW, Mercedes, Coca-Cola, ...). " +
        "Scrivi sempre 'generic' o 'unbranded' per qualsiasi oggetto riconoscibile.\n" +
        "- Se il brand è una stazione di servizio o officina: non inventare treni/binari/ferrovie.\n" +
        "Rispondi SOLO col testo del prompt, senza virgolette, senza preamboli." +
        (brandHint ? `\n\nContesto marchio: ${brandHint}` : ""),
      userMessage: `Testo della bozza:\n${draftText.slice(0, 1200)}`,
      maxTokens: 400,
      responseMimeType: "text/plain",
    });
    const prompt = r.text
      .trim()
      .replace(/^["'`]+|["'`]+$/g, "")
      .slice(0, 500);
    if (prompt.length < 10) {
      return { ok: false, error: "Il modello non ha prodotto un prompt valido. Riprova." };
    }
    return { ok: true, prompt };
  } catch (err) {
    return {
      ok: false,
      error: `Suggerimento fallito: ${err instanceof Error ? err.message : "errore"}.`,
    };
  }
}

export async function startFalVideoAction(input: {
  brandId: string;
  draftId: string;
  prompt?: string;
  durationSeconds?: number;
  /** Chiave UI: "default" | "kling-2.5-turbo-pro" | "kling-3-pro" | "kling-3-pro-text" */
  modelKey?: string;
  /** Modalita' text-to-video: nessuna immagine di partenza, aspect ratio
   * libero. Usato con modelKey "kling-3-pro-text". */
  textOnly?: boolean;
  /** Aspect ratio per text-to-video. Ignorato per image-to-video (ereditato
   * dall'immagine). Valori: "9:16" | "1:1" | "16:9". */
  aspectRatio?: "9:16" | "1:1" | "16:9";
}): Promise<StartVideoResult> {
  const session = await getSessionOrRedirect();
  try {
    requireCapability(session, "content.generate");
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Non autorizzato." };
  }

  const brand = await getBrandById(session.organizationId, input.brandId);
  if (!brand) return { ok: false, error: "Marchio non trovato." };

  const draft = await getContentDraft(input.draftId, session.organizationId);
  if (!draft) return { ok: false, error: "Bozza non trovata." };
  if (draft.brandId !== brand.id) {
    return { ok: false, error: "La bozza non appartiene a questo marchio." };
  }

  // Branch text-to-video: non serve immagine allegata; aspect ratio dalla UI.
  let asset: Awaited<ReturnType<typeof getMediaAssetById>> | null = null;
  if (!input.textOnly) {
    if (!draft.mediaAssetId) {
      return {
        ok: false,
        error:
          "Serve un'immagine allegata (o passa a modalita' 'Da testo' per generare un video senza immagine).",
      };
    }
    asset = await getMediaAssetById(session.organizationId, draft.mediaAssetId);
    if (!asset) {
      return { ok: false, error: "Immagine della bozza non trovata nella libreria." };
    }
  }

  // Modello: allowlist via FAL_VIDEO_MODEL_BY_KEY.
  const effectiveModel: FalVideoModelId =
    FAL_VIDEO_MODEL_BY_KEY[input.modelKey ?? "default"] ?? FAL_VIDEO_MODEL;
  // Durata: Veo 3.1 è fissa 8s (vincolo modello). Kling: 5 o 10.
  // Allow-list server-side anti-abuse.
  const { FAL_VIDEO_FIXED_DURATION } = await import("@/lib/ai/fal-config");
  const fixedForModel = FAL_VIDEO_FIXED_DURATION[effectiveModel];
  const ALLOWED_DURATIONS = fixedForModel ? [fixedForModel] : [5, 10];
  const requestedDuration = fixedForModel ?? Number(input.durationSeconds);
  const duration = ALLOWED_DURATIONS.includes(requestedDuration)
    ? requestedDuration
    : (ALLOWED_DURATIONS[0] ?? 5);
  const costPerSec = FAL_VIDEO_COST_PER_SECOND_USD[effectiveModel] ?? FAL_VIDEO_COST_USD / 5;
  const costForDuration = costPerSec * duration;

  const pre = await preflight(session.organizationId, costForDuration);
  if (!pre.ok) return pre;

  // Prompt animazione: DEVE essere senza nome del marchio (evita che il
  // modello renderizzi insegne/loghi finti "for Lenny"). Descrive solo il
  // movimento di camera e il mood visivo. Se l'utente ha scritto in
  // italiano, lo traduciamo via Gemini a inglese (Kling v2 capisce meglio).
  const rawPrompt = input.prompt && input.prompt.trim().length > 0 ? input.prompt.trim() : "";
  let prompt: string;
  if (rawPrompt.length === 0) {
    prompt =
      "Cinematic subtle animation. Slow zoom in, soft camera movement, natural lighting. No text overlay, no logos, no signs.";
  } else {
    const looksItalian =
      /\b(il|la|un|una|con|zoom|movimento|camera|luce|calda|fredda|lento|veloce|notte|giorno)\b/i.test(
        rawPrompt,
      );
    if (looksItalian) {
      try {
        const { generateText } = await import("@/lib/ai/gemini");
        const r = await generateText({
          systemPrompt:
            "Translate the user's Italian video animation instruction into concise English suitable for Kling v2 image-to-video model. Describe only camera movement, lighting and mood. Output ONLY the English instruction, no preamble, no quotes, max 300 characters.",
          userMessage: rawPrompt.slice(0, 1000),
          maxTokens: 200,
          responseMimeType: "text/plain",
        });
        const translated = r.text.trim().replace(/^["']+|["']+$/g, "");
        prompt = translated.length >= 3 ? translated : rawPrompt;
      } catch {
        // Fallback: usa il prompt originale (Kling ha un multilingual encoder
        // approssimativo che capisce italiano semplice).
        prompt = rawPrompt;
      }
    } else {
      prompt = rawPrompt;
    }
  }
  // Blocco AG round 3: Veo tende a renderizzare marchi reali (es. BMW,
  // Mercedes) anche se nel prompt diciamo "no logos". Appendiamo esplicito
  // un filtro anti-brand in inglese che il modello rispetta meglio della
  // negazione generica. Idempotente: skip se gia' presente.
  // Wording esatto richiesto dall'Owner (round 18-12-26):
  // "generic unbranded car, no logos, no badges, no recognizable
  // manufacturer design" + esplicito elenco marchi noti per contrastare
  // la tendenza di Veo/Kling a riprodurre BMW grille / Mercedes star.
  const ANTI_BRAND_SUFFIX =
    "Generic unbranded car, no logos, no badges, no recognizable manufacturer design. No BMW, no Mercedes, no Audi, no Volkswagen, no real car brands, no license plates, no readable text.";
  if (!prompt.toLowerCase().includes("unbranded")) {
    prompt = `${prompt.trim()} ${ANTI_BRAND_SUFFIX}`.trim();
  }
  prompt = prompt.slice(0, 2000);

  const aspectRatio = input.aspectRatio ?? "9:16";
  // Webhook URL: se configurato, fal invoca il nostro endpoint al
  // completamento. Senza webhook il video viene salvato solo quando
  // l'utente riapre la bozza (auto-recover on page load) o tramite
  // Diagnostica orfani.
  // Round 5: usa getAppBaseUrl (APP_BASE_URL/NEXT_PUBLIC_APP_URL/
  // VERCEL_PROJECT_PRODUCTION_URL) invece di VERCEL_URL — dominio stabile.
  const appUrl = (await import("@/lib/app-url")).getAppBaseUrl();
  const webhookSecret = process.env["FAL_WEBHOOK_SECRET"];
  const webhookUrl =
    appUrl && webhookSecret
      ? `${appUrl}/api/fal/video-webhook?token=${encodeURIComponent(webhookSecret)}`
      : undefined;
  // Log DIAGNOSTICO: senza webhookUrl il job resta pending finche' l'utente
  // non riapre la bozza o apre Diagnostica. L'Owner deve configurare le
  // env NEXT_PUBLIC_APP_URL + FAL_WEBHOOK_SECRET su Vercel.
  console.log("[fal-video] webhook config", {
    appUrlConfigured: !!appUrl,
    webhookSecretConfigured: !!webhookSecret,
    webhookUrlPreview: webhookUrl ? webhookUrl.replace(/token=[^&]+/, "token=***") : null,
  });
  let submit;
  try {
    submit = await submitVideoJob({
      // text-to-video: imageUrl non serve (il wrapper lo omette). Qui
      // passiamo empty string e wrapper decide in base al modello.
      imageUrl: asset?.signedUrl ?? "",
      prompt,
      durationSeconds: duration,
      aspectRatio,
      modelId: effectiveModel,
      textOnly: !!input.textOnly,
      ...(webhookUrl && { webhookUrl }),
    });
  } catch (err) {
    console.error("[fal-video] submit failed", {
      brandSlug: brand.slug,
      draftId: input.draftId,
      err: err instanceof Error ? err.message : String(err),
    });
    return { ok: false, error: mapErr(err) };
  }

  // Log spesa + audit SUBITO (parità con fal images). Usiamo costForDuration
  // perché submit.estimatedCostUsd è base 5s: la durata effettiva è
  // controllata server-side.
  try {
    await logSpend({
      organizationId: session.organizationId,
      brandId: brand.id,
      category: "fal",
      action: "media.ai_video_submitted",
      costUsd: costForDuration,
      tokensIn: 0,
      tokensOut: 0,
      targetType: "draft",
      targetId: input.draftId,
    });
  } catch {
    // best-effort
  }

  const job = await insertFalVideoJob({
    organizationId: session.organizationId,
    brandId: brand.id,
    draftId: input.draftId,
    requestId: submit.requestId,
    modelId: effectiveModel,
    // Salviamo il testo ITALIANO dell'utente (o default italiano): è quello
    // che poi viene usato nella caption del media. Il prompt tradotto in
    // inglese serve solo per il submit a fal, non serve conservarlo.
    prompt: rawPrompt || "Animazione cinematografica dell'immagine",
    imageUrl: asset?.signedUrl ?? "(nessuna immagine, text-to-video)",
    requestedBy: session.userId,
    statusUrl: submit.statusUrl,
    responseUrl: submit.responseUrl,
  });

  await logAuditEvent({
    organizationId: session.organizationId,
    actorUserId: session.userId,
    actorKind: "user",
    action: "media.ai_video_submitted",
    target: `draft:${input.draftId}`,
    details: {
      provider: "fal.ai",
      // FIX Blocco AF: usa il modello EFFETTIVO (Veo / Kling in base a
      // modelKey scelto), non la costante legacy FAL_VIDEO_MODEL.
      model: effectiveModel,
      textOnly: !!input.textOnly,
      aspectRatio,
      durationSeconds: duration,
      requestId: submit.requestId,
      // costForDuration = costPerSec * duration (es. 0.4 * 8 = 3.2 per Veo).
      estimatedCostUsd: costForDuration,
    },
  });

  // Background polling con `after()`: dopo che la server action risponde
  // al client, continua a girare fino a ~55s sulla stessa invocazione
  // Vercel (maxDuration del page = 60s), pollando fal ogni 10s. Se il
  // video si completa entro il tempo, viene salvato SENZA bisogno del
  // webhook o del cron. Se non si completa, resta per auto-recover al
  // prossimo apri bozza / Home / Libreria / Diagnostica orfani.
  const jobId = job.id;
  after(async () => {
    const start = Date.now();
    const DEADLINE_MS = 55_000;
    const POLL_INTERVAL_MS = 10_000;
    console.log("[fal-video] after() polling start", { jobId });
    try {
      while (Date.now() - start < DEADLINE_MS) {
        await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS));
        const r = await completeFalVideoJob(jobId);
        if (r.status === "succeeded" || r.status === "failed") {
          console.log("[fal-video] after() done", {
            jobId,
            status: r.status,
            ms: Date.now() - start,
          });
          return;
        }
      }
      console.log("[fal-video] after() deadline reached (job still pending)", {
        jobId,
        ms: Date.now() - start,
      });
    } catch (err) {
      console.error("[fal-video] after() polling error", {
        jobId,
        err: err instanceof Error ? err.message : String(err),
      });
    }
  });

  return { ok: true, jobId: job.id, requestId: submit.requestId };
}

export async function getFalVideoJobStatusAction(input: {
  jobId: string;
}): Promise<VideoStatusResult> {
  const session = await getSessionOrRedirect();
  try {
    requireCapability(session, "content.generate");
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Non autorizzato." };
  }
  const job = await getFalVideoJobById(input.jobId, session.organizationId);
  if (!job) return { ok: false, error: "Job non trovato." };

  const r = await completeFalVideoJob(input.jobId);
  if (!r.ok && r.errorMessage) return { ok: false, error: r.errorMessage };
  return {
    ok: true,
    jobId: input.jobId,
    status: r.status,
    outputUrl: r.outputUrl,
    assetId: r.assetId,
    errorMessage: r.errorMessage,
  };
}

async function downloadAndSaveVideo(input: {
  videoUrl: string;
  organizationId: string;
  brandId: string;
  caption: string;
  tags: string[];
  uploadedBy: string;
}) {
  const res = await fetch(input.videoUrl, {
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(90_000),
  });
  if (!res.ok) throw new Error(`Download video fal fallito (${res.status}).`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.byteLength > 100 * 1024 * 1024) {
    throw new Error("Video troppo grande (>100MB).");
  }
  const assetId = randomUUID();
  const now = new Date();
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, "0");
  const storagePath = `media/${input.organizationId}/${input.brandId}/${yyyy}/${mm}/${assetId}.mp4`;

  const admin = getAdminClient();
  const { error: upErr } = await admin.storage
    .from(BUCKET)
    .upload(storagePath, buf, { contentType: "video/mp4", upsert: false });
  if (upErr) throw new Error(`Upload fal video fallito: ${upErr.message}`);
  const { data: signed, error: signErr } = await admin.storage
    .from(BUCKET)
    .createSignedUrl(storagePath, 60 * 60 * 24 * 365);
  if (signErr || !signed) {
    await admin.storage.from(BUCKET).remove([storagePath]);
    throw new Error("URL firmato video non disponibile.");
  }
  return insertMediaAsset({
    organizationId: input.organizationId,
    brandId: input.brandId,
    storagePath,
    signedUrl: signed.signedUrl,
    contentType: "video/mp4",
    sizeBytes: buf.byteLength,
    width: null,
    height: null,
    tags: input.tags,
    caption: input.caption.slice(0, 500),
    uploadedBy: input.uploadedBy,
  });
}
