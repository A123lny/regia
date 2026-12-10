"use server";

// Server actions fal.ai video image-to-video.
// 1) startFalVideoAction({draftId}) → avvia job queue, salva row, ritorna jobId
// 2) getFalVideoJobStatusAction({jobId}) → polling: se completato, scarica
//    il video, salva in bucket come brand_media_asset, allega alla bozza.

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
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
import { insertFalVideoJob, getFalVideoJobById, updateFalVideoJobStatus } from "./fal-video-repo";
import { submitVideoJob, getVideoJobStatus } from "@/lib/ai/fal-video";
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

export type SuggestVideoPromptResult =
  | { ok: true; prompt: string }
  | { ok: false; error: string };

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
  const brandHint =
    /eni|carburant|stazione.*servizio|benzin|officina|meccanic|gommist/.test(
      (brand.slug + " " + brand.displayName).toLowerCase(),
    )
      ? "Il marchio è una stazione di servizio carburante o officina meccanica: NON mostrare treni, binari, ferrovie."
      : "";

  try {
    const { generateText } = await import("@/lib/ai/gemini");
    const r = await generateText({
      systemPrompt:
        "Sei un video director che scrive prompt per Kling (image-to-video o text-to-video). " +
        "Scrivi UNA scena semplice e leggibile in italiano, max 300 caratteri. Regole:\n" +
        "- UN soggetto principale (oggetto o persona).\n" +
        "- UN movimento di camera chiaro (orbita lenta, zoom in lento, carrello laterale, dolly).\n" +
        "- UN'atmosfera (luce, mood). Niente tagli, niente multi-scena.\n" +
        "- NIENTE gesti tecnici delle mani con attrezzi (Kling li rende male).\n" +
        "- NIENTE testi sovrimpressi, loghi, scritte, insegne.\n" +
        "- Se il brand è una stazione di servizio o officina: non inventare treni/binari/ferrovie.\n" +
        "Rispondi SOLO col testo del prompt, senza virgolette, senza preamboli." +
        (brandHint ? `\n\nContesto marchio: ${brandHint}` : ""),
      userMessage: `Testo della bozza:\n${draftText.slice(0, 1200)}`,
      maxTokens: 300,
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

  // Allow-list durate accettate (5 o 10s): evita che un client malevolo
  // imposti durata 60s pagando come 5s nel preflight.
  const ALLOWED_DURATIONS = [5, 10];
  const duration = ALLOWED_DURATIONS.includes(Number(input.durationSeconds))
    ? Number(input.durationSeconds)
    : 5;
  // Modello: allowlist via FAL_VIDEO_MODEL_BY_KEY. Default = kling v2 master.
  const effectiveModel: FalVideoModelId =
    FAL_VIDEO_MODEL_BY_KEY[input.modelKey ?? "default"] ?? FAL_VIDEO_MODEL;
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
  prompt = prompt.slice(0, 2000);

  const aspectRatio = input.aspectRatio ?? "9:16";
  // Webhook URL: se configurato, fal invoca il nostro endpoint al
  // completamento. Senza webhook il video verrebbe salvato solo se
  // l'utente ricarica la bozza (polling UI) o tramite cron recovery.
  const appUrl =
    process.env["NEXT_PUBLIC_APP_URL"]?.replace(/\/$/, "") ??
    (process.env["VERCEL_URL"] ? `https://${process.env["VERCEL_URL"]}` : "");
  const webhookSecret = process.env["FAL_WEBHOOK_SECRET"];
  const webhookUrl =
    appUrl && webhookSecret
      ? `${appUrl}/api/fal/video-webhook?token=${encodeURIComponent(webhookSecret)}`
      : undefined;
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
    // Salviamo il testo ITALIANO dell'utente (o default italiano): e' quello
    // che poi viene usato nella caption del media. Il prompt tradotto in
    // inglese serve solo per il submit a fal, non serve conservarlo.
    prompt: rawPrompt || "Animazione cinematografica dell'immagine",
    imageUrl: asset?.signedUrl ?? "(nessuna immagine, text-to-video)",
    requestedBy: session.userId,
  });

  await logAuditEvent({
    organizationId: session.organizationId,
    actorUserId: session.userId,
    actorKind: "user",
    action: "media.ai_video_submitted",
    target: `draft:${input.draftId}`,
    details: {
      provider: "fal.ai",
      model: FAL_VIDEO_MODEL,
      requestId: submit.requestId,
      estimatedCostUsd: submit.estimatedCostUsd,
    },
  });

  return { ok: true, jobId: job.id, requestId: submit.requestId };
}

/**
 * Core: dato un job fal_video_jobs id, pulisce su fal, scarica, salva su
 * bucket, attacca alla bozza. Idempotente: se gia' succeeded ritorna presto.
 * Usata da: status action (polling UI), webhook fal, cron recovery.
 */
export async function completeFalVideoJob(jobId: string): Promise<{
  ok: boolean;
  status: "queued" | "in_progress" | "succeeded" | "failed";
  outputUrl: string | null;
  assetId: string | null;
  errorMessage: string | null;
}> {
  const job = await getFalVideoJobById(jobId, null);
  if (!job) {
    return { ok: false, status: "failed", outputUrl: null, assetId: null, errorMessage: "Job non trovato" };
  }
  if (job.status === "succeeded" || job.status === "failed") {
    return {
      ok: true,
      status: job.status,
      outputUrl: job.outputUrl,
      assetId: job.assetId,
      errorMessage: job.errorMessage,
    };
  }

  console.log("[fal-video] complete poll", { jobId, requestId: job.requestId, model: job.modelId });

  let s;
  try {
    s = await getVideoJobStatus(job.requestId);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Errore polling fal.";
    console.error("[fal-video] poll error", { jobId, msg });
    return { ok: false, status: "in_progress", outputUrl: null, assetId: null, errorMessage: msg };
  }

  if (s.status === "succeeded") {
    let asset;
    try {
      asset = await downloadAndSaveVideo({
        videoUrl: s.videoUrl,
        organizationId: job.organizationId,
        brandId: job.brandId,
        caption: `[Video AI] ${job.prompt.slice(0, 100)}`,
        tags: ["ai-generated", "fal-ai", "video"],
        uploadedBy: job.requestedBy,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Errore salvataggio video.";
      console.error("[fal-video] save error", { jobId, msg });
      await updateFalVideoJobStatus({ jobId: job.id, status: "failed", errorMessage: msg });
      return { ok: false, status: "failed", outputUrl: null, assetId: null, errorMessage: msg };
    }
    if (job.draftId) {
      try {
        await setDraftMediaAsset(job.organizationId, job.draftId, asset.id);
      } catch {
        // non blocca
      }
    }
    await updateFalVideoJobStatus({
      jobId: job.id,
      status: "succeeded",
      outputUrl: s.videoUrl,
      durationSeconds: s.durationSeconds ?? null,
      assetId: asset.id,
    });
    console.log("[fal-video] succeeded", { jobId, assetId: asset.id });
    if (job.draftId) revalidatePath(`/contenuti`);
    return {
      ok: true,
      status: "succeeded",
      outputUrl: s.videoUrl,
      assetId: asset.id,
      errorMessage: null,
    };
  }
  if (s.status === "failed") {
    await updateFalVideoJobStatus({
      jobId: job.id,
      status: "failed",
      errorMessage: s.errorMessage,
    });
    console.warn("[fal-video] failed", { jobId, err: s.errorMessage });
    return { ok: true, status: "failed", outputUrl: null, assetId: null, errorMessage: s.errorMessage };
  }
  // in_progress o queued
  if (s.status !== job.status) {
    await updateFalVideoJobStatus({ jobId: job.id, status: s.status });
  }
  return { ok: true, status: s.status, outputUrl: null, assetId: null, errorMessage: null };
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
