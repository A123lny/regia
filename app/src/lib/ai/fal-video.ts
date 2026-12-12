// Generazione video fal.ai (image-to-video). Pattern queue async per gestire
// render che durano 30-120s (oltre il limite Vercel Functions sincrone).
//
// Flusso:
//   submitVideoJob({ imageUrl, prompt }) → requestId
//   getVideoJobStatus(requestId) → { status, videoUrl? }
//
// Il caller (fal-video-actions.ts) salva la row in creatomate_renders o in
// una tabella dedicata e polla fino a succeeded.

import "server-only";
import { fal } from "@fal-ai/client";
import { FAL_VIDEO_MODEL, FAL_VIDEO_COST_USD, FAL_VIDEO_DEFAULT_DURATION_S, type FalVideoModelId } from "./fal-config";
import { FalConfigError, FalApiError, FalRateLimitError } from "./fal";

let configured = false;
function ensureConfigured(): void {
  if (configured) return;
  const key = process.env["FAL_KEY"];
  if (!key || !key.trim()) throw new FalConfigError();
  fal.config({ credentials: key });
  configured = true;
}

export type SubmitVideoInput = {
  imageUrl: string;
  prompt: string;
  durationSeconds?: number;
  aspectRatio?: "16:9" | "9:16" | "1:1";
  modelId?: FalVideoModelId;
  // Se true: endpoint text-to-video (es. Kling 3 pro text-to-video).
  // image_url viene omesso.
  textOnly?: boolean;
  // URL public del nostro endpoint webhook. Se presente, fal.ai la invoca
  // al completamento (POST con request_id). Lato nostro completiamo il
  // job senza dipendere dal polling della pagina aperta dell'utente.
  webhookUrl?: string;
};

export type SubmitVideoResult = {
  requestId: string;
  estimatedCostUsd: number;
};

export async function submitVideoJob(input: SubmitVideoInput): Promise<SubmitVideoResult> {
  ensureConfigured();
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const modelId = input.modelId ?? FAL_VIDEO_MODEL;
    // Veo 3.1: endpoint ha parametri leggermente diversi da Kling.
    //  - duration fissa 8s (il modello la gestisce internamente, non va passata)
    //  - resolution: "1080p" (consigliato) o "720p" fallback
    //  - enable_audio: true per audio ambiente nativo
    //  - aspect_ratio supportato (9:16, 1:1, 16:9)
    const isVeo = modelId.startsWith("fal-ai/veo3");
    // Text-to-video: NIENTE image_url. Image-to-video: image_url obbligatorio.
    const payload: Record<string, unknown> = {
      prompt: input.prompt.slice(0, 2000),
      aspect_ratio: input.aspectRatio ?? "9:16",
    };
    if (isVeo) {
      payload["resolution"] = "1080p";
      // Blocco AF: fal.ai usa "generate_audio" per Veo (non "enable_audio").
      payload["generate_audio"] = true;
      // Veo: duration fissa 8s dal modello.
    } else {
      payload["duration"] = input.durationSeconds ?? FAL_VIDEO_DEFAULT_DURATION_S;
    }
    if (!input.textOnly) {
      payload["image_url"] = input.imageUrl;
    }
    const submitOptions: Record<string, unknown> = { input: payload };
    // webhookUrl: fal invia POST al completamento. Il @fal-ai/client passa
    // questo campo come "fal_webhook" nella richiesta a fal.ai.
    if (input.webhookUrl) submitOptions["webhookUrl"] = input.webhookUrl;
    // Log diagnostico CRITICO: cosa stiamo davvero mandando a fal. Niente
    // image_url (puo' essere signed URL con token): solo lunghezza + host.
    console.log("[fal-video] queue.submit params", {
      modelId,
      textOnly: !!input.textOnly,
      aspect_ratio: payload["aspect_ratio"],
      duration: payload["duration"],
      promptLength: String(payload["prompt"] ?? "").length,
      imageUrlHost: input.textOnly
        ? null
        : (() => {
            try {
              return new URL(input.imageUrl).host;
            } catch {
              return "invalid";
            }
          })(),
      webhookUrlSet: Boolean(input.webhookUrl),
      webhookUrlHost: input.webhookUrl
        ? (() => {
            try {
              return new URL(input.webhookUrl).host;
            } catch {
              return "invalid";
            }
          })()
        : null,
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { request_id } = (await fal.queue.submit(modelId, submitOptions as any)) as {
      request_id: string;
    };
    console.log("[fal-video] queue.submit ok", { request_id, modelId });
    if (!request_id) {
      throw new FalApiError(502, "fal.ai video non ha restituito request_id.");
    }
    return { requestId: request_id, estimatedCostUsd: FAL_VIDEO_COST_USD };
  } catch (err) {
    if (err instanceof FalConfigError || err instanceof FalApiError) throw err;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const anyErr = err as any;
    const status = typeof anyErr?.status === "number" ? anyErr.status : 0;
    if (status === 401 || status === 403) throw new FalConfigError("Chiave fal.ai non valida.");
    if (status === 429) throw new FalRateLimitError();
    throw new FalApiError(
      status || 500,
      `fal.ai video submit: ${anyErr?.message ?? "errore sconosciuto"}`,
    );
  }
}

export type VideoJobStatus =
  | { status: "queued" | "in_progress" }
  | { status: "succeeded"; videoUrl: string; durationSeconds?: number }
  | { status: "failed"; errorMessage: string };

export async function getVideoJobStatus(requestId: string): Promise<VideoJobStatus> {
  ensureConfigured();
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const s = (await fal.queue.status(FAL_VIDEO_MODEL, { requestId })) as any;
    const st = String(s?.status ?? "").toUpperCase();
    if (st === "COMPLETED" || st === "OK") {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const result = (await fal.queue.result(FAL_VIDEO_MODEL, { requestId })) as any;
      const data = result?.data ?? result;
      const videoUrl = data?.video?.url ?? data?.url;
      if (!videoUrl) {
        return { status: "failed", errorMessage: "fal.ai video: output url mancante." };
      }
      const duration = typeof data?.duration === "number" ? data.duration : undefined;
      return duration !== undefined
        ? { status: "succeeded", videoUrl, durationSeconds: duration }
        : { status: "succeeded", videoUrl };
    }
    if (st === "FAILED" || st === "ERROR") {
      const errMsg = String(s?.error?.message ?? s?.error ?? "Render video fallito");
      return { status: "failed", errorMessage: errMsg };
    }
    if (st === "IN_PROGRESS") return { status: "in_progress" };
    return { status: "queued" };
  } catch (err) {
    // Se non è un errore terminale (401/404), trattalo come in progress per
    // non terminare prematuramente il polling su glitch transitori.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const anyErr = err as any;
    const status = typeof anyErr?.status === "number" ? anyErr.status : 0;
    if (status === 401 || status === 403) throw new FalConfigError();
    if (status === 404) {
      return { status: "failed", errorMessage: "Job fal.ai non trovato." };
    }
    return { status: "in_progress" };
  }
}
