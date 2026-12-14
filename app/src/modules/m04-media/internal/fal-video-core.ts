// Core: funzioni server-side per il flusso async dei video fal.ai.
// NON e' "use server": le funzioni qui NON devono essere esposte come
// Server Action RPC (altrimenti chiunque loggato potrebbe completare job
// di altri tenant — broken access control).
//
// I caller legittimi importano da qui normalmente (server-only):
//  - /api/fal/video-webhook (webhook da fal)
//  - /api/cron/fal-video-recovery (cron Vercel)
//  - fal-video-actions.ts (server action user-facing, dopo tenant check)

import "server-only";
import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { getAdminClient } from "@/lib/db/admin";
import { getVideoJobStatus } from "@/lib/ai/fal-video";
import { getFalVideoJobById, updateFalVideoJobStatus } from "./fal-video-repo";
import { insertMediaAsset, setDraftMediaAsset } from "./media-assets-repo";
import { logAuditEvent } from "@/lib/audit/log";

const BUCKET = "content-media";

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
  // Blocco AG: alzato a 200MB per Veo 3.1 1080p 8s con audio (regolarmente
  // 30-150MB). Il vincolo DB media_size_check e' allineato a 200MB.
  if (buf.byteLength > 200 * 1024 * 1024) {
    throw new Error("Video troppo grande (>200MB).");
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
    throw new Error("Video salvato ma firma URL fallita.");
  }
  const asset = await insertMediaAsset({
    organizationId: input.organizationId,
    brandId: input.brandId,
    storagePath,
    signedUrl: signed.signedUrl,
    contentType: "video/mp4",
    sizeBytes: buf.byteLength,
    width: null,
    height: null,
    tags: input.tags,
    caption: input.caption,
    uploadedBy: input.uploadedBy,
  });
  return asset;
}

/**
 * Dato un job fal_video_jobs id, polla fal, scarica, salva su bucket,
 * attacca alla bozza. Idempotente: se gia' succeeded ritorna presto.
 * Usata da: webhook fal, cron recovery, status action (dopo tenant check).
 *
 * SECURITY: questa funzione bypassa il tenant filter sul lookup del job
 * (getFalVideoJobById(jobId, null)). I caller DEVONO averne verificato la
 * tenancy PRIMA di chiamarla, oppure essere endpoint autenticati server-
 * level (webhook con token, cron con CRON_SECRET).
 */
export async function completeFalVideoJob(
  jobId: string,
  options: { force?: boolean } = {},
): Promise<{
  ok: boolean;
  status: "queued" | "in_progress" | "succeeded" | "failed";
  outputUrl: string | null;
  assetId: string | null;
  errorMessage: string | null;
}> {
  const job = await getFalVideoJobById(jobId, null);
  if (!job) {
    return {
      ok: false,
      status: "failed",
      outputUrl: null,
      assetId: null,
      errorMessage: "Job non trovato",
    };
  }
  // Succeeded: idempotenza totale, non riprovare mai (evita double-insert asset).
  if (job.status === "succeeded") {
    return {
      ok: true,
      status: job.status,
      outputUrl: job.outputUrl,
      assetId: job.assetId,
      errorMessage: job.errorMessage,
    };
  }
  // Failed: normalmente non riprovare. Con force:true riproviamo (il caller
  // deve aver appurato che il video e' ancora recuperabile da fal — es.
  // insert fallito per limite DB ora alzato, ma la queue fal ha il video).
  if (job.status === "failed" && !options.force) {
    return {
      ok: true,
      status: job.status,
      outputUrl: job.outputUrl,
      assetId: job.assetId,
      errorMessage: job.errorMessage,
    };
  }

  console.log("[fal-video] complete poll", {
    jobId,
    requestId: job.requestId,
    model: job.modelId,
  });

  let s;
  try {
    // Blocco AG: passiamo il modelId per interrogare la coda GIUSTA.
    // Prima si usava la costante FAL_VIDEO_MODEL (kling-v2): per Veo o altri
    // modelli diversi dal default il polling cadeva su 404 "Job non trovato".
    // Round 2: passiamo anche status_url/response_url (se salvate) per
    // polling resiliente al model id.
    s = await getVideoJobStatus(job.requestId, job.modelId, job.statusUrl, job.responseUrl);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Errore polling fal.";
    console.error("[fal-video] poll error", { jobId, msg });
    return {
      ok: false,
      status: "in_progress",
      outputUrl: null,
      assetId: null,
      errorMessage: msg,
    };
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
      return {
        ok: false,
        status: "failed",
        outputUrl: null,
        assetId: null,
        errorMessage: msg,
      };
    }
    if (job.draftId) {
      try {
        // No-overwrite guard: se la bozza ha gia' un media allegato (quello
        // attualmente in media_asset_id) e quel media e' stato caricato
        // DOPO la creazione del job, non sovrascrivere. Il nuovo video
        // resta salvato solo in Libreria (asset.id gia' insertato sopra).
        // L'utente puo' allegarlo manualmente dal picker.
        const { getContentDraft } = await import("@/modules/m03-editorial/public");
        const currentDraft = await getContentDraft(job.draftId, job.organizationId);
        let shouldAttach = true;
        if (currentDraft?.mediaAssetId) {
          const { getMediaAssetById } = await import("./media-assets-repo");
          const current = await getMediaAssetById(job.organizationId, currentDraft.mediaAssetId);
          if (current && new Date(current.uploadedAt) > new Date(job.createdAt)) {
            shouldAttach = false;
            console.log("[fal-video] skip attach (newer media already on draft)", {
              jobId: job.id,
              draftId: job.draftId,
              currentAssetId: current.id,
              currentAssetUploadedAt: current.uploadedAt,
              jobCreatedAt: job.createdAt,
            });
          }
        }
        if (shouldAttach) {
          await setDraftMediaAsset(job.organizationId, job.draftId, asset.id);
        }
      } catch (err) {
        console.warn("[fal-video] attach check failed, proceeding with no-attach", {
          jobId: job.id,
          err: err instanceof Error ? err.message : String(err),
        });
        // Non sovrascrivere di default in caso di dubbio: il video resta in Libreria.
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
    // Audit event in Registro: Owner vede il fallimento senza dover
    // andare in Diagnostica.
    try {
      await logAuditEvent({
        organizationId: job.organizationId,
        actorUserId: job.requestedBy,
        actorKind: "system",
        action: "media.ai_video_failed",
        target: job.draftId ? `draft:${job.draftId}` : `brand:${job.brandId}`,
        details: {
          provider: "fal.ai",
          model: job.modelId,
          requestId: job.requestId,
          errorMessage: s.errorMessage,
        },
      });
    } catch (err) {
      console.warn("[fal-video] audit fail event failed", {
        jobId,
        err: err instanceof Error ? err.message : String(err),
      });
    }
    return {
      ok: true,
      status: "failed",
      outputUrl: null,
      assetId: null,
      errorMessage: s.errorMessage,
    };
  }

  // not_found: fal ha restituito 404 sullo stato. Nei primi 60s puo' essere
  // solo eventual consistency della queue di fal; oltre, l'endpoint o il
  // request_id sono davvero errati e marchiamo failed.
  const ageMs = Date.now() - new Date(job.createdAt).getTime();
  if (s.status === "not_found") {
    const TOLERANCE_MS = 60_000;
    if (ageMs < TOLERANCE_MS) {
      console.log("[fal-video] not_found within tolerance, waiting", {
        jobId: job.id,
        ageMs,
        toleranceMs: TOLERANCE_MS,
      });
      return {
        ok: true,
        status: "in_progress",
        outputUrl: null,
        assetId: null,
        errorMessage: null,
      };
    }
    const msg = `Job fal.ai non trovato (request ${job.requestId.slice(0, 8)}..., modello ${job.modelId}). L'endpoint potrebbe essere sbagliato o il request_id scartato dalla queue.`;
    await updateFalVideoJobStatus({ jobId: job.id, status: "failed", errorMessage: msg });
    try {
      await logAuditEvent({
        organizationId: job.organizationId,
        actorUserId: job.requestedBy,
        actorKind: "system",
        action: "media.ai_video_failed",
        target: job.draftId ? `draft:${job.draftId}` : `brand:${job.brandId}`,
        details: {
          provider: "fal.ai",
          model: job.modelId,
          requestId: job.requestId,
          errorMessage: msg,
          reason: "not_found_after_tolerance",
          ageSeconds: Math.floor(ageMs / 1000),
        },
      });
    } catch {
      // best-effort
    }
    return {
      ok: true,
      status: "failed",
      outputUrl: null,
      assetId: null,
      errorMessage: msg,
    };
  }

  // in_progress o queued: safety-net timeout 15 min.
  // Veo 3.1 e Kling 3 Pro completano entro ~10 min; oltre i 15 e' palese
  // che qualcosa e' andato storto (fal queue bloccata, endpoint sbagliato
  // che fal non segnala, timeout implicito). Marca failed per evitare
  // "sparizione silenziosa" segnalata dall'utente.
  const MAX_PENDING_MS = 15 * 60 * 1000;
  if (ageMs > MAX_PENDING_MS) {
    const msg = `Timeout: il video fal non si e' completato entro 15 minuti (stato fal: ${s.status}). Nessun video salvato.`;
    await updateFalVideoJobStatus({ jobId: job.id, status: "failed", errorMessage: msg });
    try {
      await logAuditEvent({
        organizationId: job.organizationId,
        actorUserId: job.requestedBy,
        actorKind: "system",
        action: "media.ai_video_failed",
        target: job.draftId ? `draft:${job.draftId}` : `brand:${job.brandId}`,
        details: {
          provider: "fal.ai",
          model: job.modelId,
          requestId: job.requestId,
          errorMessage: msg,
          reason: "timeout_15min",
          ageMinutes: Math.floor(ageMs / 60000),
        },
      });
    } catch {
      // best-effort
    }
    return {
      ok: true,
      status: "failed",
      outputUrl: null,
      assetId: null,
      errorMessage: msg,
    };
  }
  if (s.status !== job.status) {
    await updateFalVideoJobStatus({ jobId: job.id, status: s.status });
  }
  return { ok: true, status: s.status, outputUrl: null, assetId: null, errorMessage: null };
}
