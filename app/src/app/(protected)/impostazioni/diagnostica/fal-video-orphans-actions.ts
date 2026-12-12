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
import {
  listPendingFalVideoJobsByOrg,
  listFailedFalVideoJobsByOrg,
  getFalVideoJobById,
} from "@/modules/m04-media/internal/fal-video-repo";
import { completeFalVideoJob } from "@/modules/m04-media/internal/fal-video-core";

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
};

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
  const toRow = (j: Awaited<ReturnType<typeof listPendingFalVideoJobsByOrg>>[number]) => ({
    jobId: j.id,
    requestId: j.requestId,
    modelId: j.modelId,
    draftId: j.draftId,
    status: j.status,
    createdAt: j.createdAt,
    ageMinutes: Math.floor((now - new Date(j.createdAt).getTime()) / 60_000),
    prompt: j.prompt,
    errorMessage: j.errorMessage,
  });
  return {
    ok: true,
    items: pending.map(toRow),
    failedItems: failed.map(toRow),
  };
}

export type RecoverResult =
  | { ok: true; status: string; outputUrl: string | null; assetId: string | null }
  | { ok: false; error: string };

export async function recoverFalVideoJobAction(jobId: string): Promise<RecoverResult> {
  const session = await getSessionOrRedirect();
  requireCapability(session, "team.manage");
  // completeFalVideoJob carica il job con il filtro tenant=null (bypass),
  // ma controlliamo manualmente la tenancy qui prima di invocarlo.
  const job = await getFalVideoJobById(jobId, session.organizationId);
  if (!job) return { ok: false, error: "Job non trovato o non appartiene alla tua org." };
  try {
    const r = await completeFalVideoJob(jobId);
    return {
      ok: true,
      status: r.status,
      outputUrl: r.outputUrl,
      assetId: r.assetId,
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
