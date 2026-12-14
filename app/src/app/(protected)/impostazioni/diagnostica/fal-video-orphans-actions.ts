"use server";

// Diagnostica: recupero di video fal.ai orfani (job pagati ma non salvati).
// Un job diventa "orfano" quando:
//  - fal ha accettato la submit (request_id salvato nel nostro DB)
//  - il webhook non e' arrivato (es. endpoint non raggiungibile, URL app
//    non configurato, token mancante al tempo della submit)
//  - l'utente non ha ricaricato la pagina per far scattare il polling UI
//  - il cron 2min non e' attivo (Hobby plan senza secret / fuori quota)
// La recovery chiama completeFalVideoJob che pollisce fal, scarica il
// video, salva su bucket e lo allega alla bozza se presente.

import { getSessionOrRedirect } from "@/lib/auth/session";
import { requireCapability } from "@/lib/auth/permissions";
import { logAuditEvent } from "@/lib/audit/log";
import {
  listPendingFalVideoJobsByOrg,
  listFailedFalVideoJobsByOrg,
  getFalVideoJobById,
  completeFalVideoJob,
} from "@/modules/m04-media/server";

export type FailureKind = "save_side" | "gen_side" | "unknown";

export type PendingVideoJobRow = {
  jobId: string;
  requestId: string;
  modelId: string;
  draftId: string | null;
  status: string;
  createdAt: string;
  ageMinutes: number;
  prompt: string;
  errorMessage: string | null;
  // Solo per job falliti: categoria del fallimento per scegliere la UX.
  //  - save_side: fal ha PRODOTTO il video (gia' pagato), il nostro
  //    salvataggio e' fallito (size, upload, download). Il "Riprova" ritira
  //    il video da fal senza nuovo addebito.
  //  - gen_side: fal non ha prodotto nulla (errore modello, 404 persistente,
  //    timeout). Il "Riprova" qui non serve: va rigenerato dalla bozza (nuovo
  //    addebito). Il pulsante porta alla bozza.
  //  - unknown: pattern non riconosciuto; il button ha label neutra.
  failureKind: FailureKind;
  // Costo stimato per la rigenerazione (solo gen_side). Mostrato sul button.
  rerunCostUsd: number | null;
};

// Classifica il fallimento in base all'errorMessage. Save-side = fal ha
// prodotto, noi non siamo riusciti a salvare -> recovery senza addebito.
// Gen-side = fal non ha prodotto -> rigenerazione necessaria (addebito nuovo).
function classifyFailure(errorMessage: string | null): FailureKind {
  if (!errorMessage) return "unknown";
  const m = errorMessage.toLowerCase();
  // Pattern gen-side: fal ha fallito la generazione, nessun video prodotto.
  if (m.includes("render video fallito")) return "gen_side";
  if (m.includes("output url mancante")) return "gen_side";
  if (m.includes("job fal.ai non trovato")) return "gen_side";
  if (m.includes("timeout")) return "gen_side";
  if (m.includes("l'endpoint potrebbe essere sbagliato")) return "gen_side";
  // Pattern save-side: fal ha prodotto, errore nostro di salvataggio.
  if (m.includes("media_size_check")) return "save_side";
  if (m.includes("video troppo grande")) return "save_side";
  if (m.includes("upload fal video fallito")) return "save_side";
  if (m.includes("firma url fallita")) return "save_side";
  if (m.includes("download video fal fallito")) return "save_side";
  if (m.includes("violates check constraint")) return "save_side";
  return "unknown";
}

export type FindPendingResult =
  | { ok: true; items: PendingVideoJobRow[]; failedItems: PendingVideoJobRow[] }
  | { ok: false; error: string };

export async function findPendingFalVideoJobsAction(): Promise<FindPendingResult> {
  const session = await getSessionOrRedirect();
  requireCapability(session, "team.manage");
  const [pending, failed] = await Promise.all([
    listPendingFalVideoJobsByOrg(session.organizationId, 5),
    listFailedFalVideoJobsByOrg(session.organizationId, 24),
  ]);
  const now = Date.now();
  const { FAL_VIDEO_COST_PER_SECOND_USD, FAL_VIDEO_FIXED_DURATION } =
    await import("@/lib/ai/fal-config");
  const toRow = (
    j: Awaited<ReturnType<typeof listPendingFalVideoJobsByOrg>>[number],
  ): PendingVideoJobRow => {
    const failureKind = j.status === "failed" ? classifyFailure(j.errorMessage) : "unknown";
    // Costo stimato di rigenerazione: cost_per_sec * durata (Veo = 8s fissa).
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const perSec = (FAL_VIDEO_COST_PER_SECOND_USD as any)[j.modelId] as number | undefined;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const fixed = (FAL_VIDEO_FIXED_DURATION as any)[j.modelId] as number | undefined;
    const durationForCost = fixed ?? j.durationSeconds ?? 5;
    const rerunCostUsd =
      failureKind === "gen_side" && typeof perSec === "number"
        ? Math.round(perSec * durationForCost * 100) / 100
        : null;
    return {
      jobId: j.id,
      requestId: j.requestId,
      modelId: j.modelId,
      draftId: j.draftId,
      status: j.status,
      createdAt: j.createdAt,
      ageMinutes: Math.floor((now - new Date(j.createdAt).getTime()) / 60_000),
      prompt: j.prompt,
      errorMessage: j.errorMessage,
      failureKind,
      rerunCostUsd,
    };
  };
  return {
    ok: true,
    items: pending.map(toRow),
    failedItems: failed.map(toRow),
  };
}

export type RecoverResult =
  | {
      ok: true;
      status: string;
      outputUrl: string | null;
      assetId: string | null;
      draftId: string | null;
      attachedToDraft: boolean;
    }
  | { ok: false; error: string };

export async function recoverFalVideoJobAction(
  jobId: string,
  options: { force?: boolean } = {},
): Promise<RecoverResult> {
  const session = await getSessionOrRedirect();
  requireCapability(session, "team.manage");
  // completeFalVideoJob carica il job con il filtro tenant=null (bypass),
  // ma controlliamo manualmente la tenancy qui prima di invocarlo.
  const job = await getFalVideoJobById(jobId, session.organizationId);
  if (!job) return { ok: false, error: "Job non trovato o non appartiene alla tua org." };
  try {
    const r = await completeFalVideoJob(jobId, options);

    // Blocco AG round 3: audit event "video AI recuperato". Il recupero
    // non addebita nulla (il video era gia' nella queue fal, abbiamo solo
    // scaricato e salvato). Chiaro nel Registro attivita'.
    if (r.status === "succeeded" && r.assetId) {
      try {
        await logAuditEvent({
          organizationId: session.organizationId,
          actorUserId: session.userId,
          actorKind: "user",
          action: "media.ai_video_recovered",
          target: job.draftId ? `draft:${job.draftId}` : `brand:${job.brandId}`,
          details: {
            provider: "fal.ai",
            model: job.modelId,
            requestId: job.requestId,
            assetId: r.assetId,
            newCharge: false,
            note: "Nessun nuovo addebito: il video era gia' prodotto da fal (recupero post-salvataggio).",
          },
        });
      } catch {
        // best-effort
      }
    }

    // Blocco AG round 3: verifica se il nuovo asset e' stato effettivamente
    // allegato alla bozza. completeFalVideoJob fa l'attach solo se la bozza
    // non ha un media piu' recente del job. Se non attaccato, il video sta
    // comunque in Libreria.
    let attachedToDraft = false;
    if (job.draftId && r.assetId) {
      try {
        const { getContentDraft } = await import("@/modules/m03-editorial/public");
        const currentDraft = await getContentDraft(job.draftId, session.organizationId);
        attachedToDraft = currentDraft?.mediaAssetId === r.assetId;
      } catch {
        attachedToDraft = false;
      }
    }

    return {
      ok: true,
      status: r.status,
      outputUrl: r.outputUrl,
      assetId: r.assetId,
      draftId: job.draftId,
      attachedToDraft,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Errore recupero.",
    };
  }
}

export async function recoverAllPendingFalVideoJobsAction(): Promise<{
  ok: boolean;
  processed: number;
  succeeded: number;
  failed: number;
}> {
  const session = await getSessionOrRedirect();
  requireCapability(session, "team.manage");
  const jobs = await listPendingFalVideoJobsByOrg(session.organizationId, 5);
  let succeeded = 0;
  let failed = 0;
  for (const j of jobs) {
    try {
      const r = await completeFalVideoJob(j.id);
      if (r.status === "succeeded") succeeded++;
      else if (r.status === "failed") failed++;
    } catch {
      failed++;
    }
  }
  return { ok: true, processed: jobs.length, succeeded, failed };
}
