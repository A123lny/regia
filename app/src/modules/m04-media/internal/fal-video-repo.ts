// Repo job video fal.ai.

import { getAdminClient } from "@/lib/db/admin";

export type FalVideoJobStatus = "queued" | "in_progress" | "succeeded" | "failed";

export type FalVideoJobRow = {
  id: string;
  organizationId: string;
  brandId: string;
  draftId: string | null;
  requestId: string;
  modelId: string;
  prompt: string;
  imageUrl: string;
  status: FalVideoJobStatus;
  outputUrl: string | null;
  durationSeconds: number | null;
  errorMessage: string | null;
  assetId: string | null;
  requestedBy: string;
  createdAt: string;
  updatedAt: string;
  succeededAt: string | null;
  failedAt: string | null;
  // URL restituite da fal.queue.submit per polling resiliente al model id.
  statusUrl: string | null;
  responseUrl: string | null;
};

const SELECT_COLS =
  "id, organization_id, brand_id, draft_id, request_id, model_id, prompt, image_url, " +
  "status, output_url, duration_seconds, error_message, asset_id, requested_by, " +
  "created_at, updated_at, succeeded_at, failed_at, status_url, response_url";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function rowToJob(r: any): FalVideoJobRow {
  return {
    id: r.id,
    organizationId: r.organization_id,
    brandId: r.brand_id,
    draftId: r.draft_id ?? null,
    requestId: r.request_id,
    modelId: r.model_id,
    prompt: r.prompt,
    imageUrl: r.image_url,
    status: r.status as FalVideoJobStatus,
    outputUrl: r.output_url ?? null,
    durationSeconds: r.duration_seconds ? Number(r.duration_seconds) : null,
    errorMessage: r.error_message ?? null,
    assetId: r.asset_id ?? null,
    requestedBy: r.requested_by,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    succeededAt: r.succeeded_at ?? null,
    failedAt: r.failed_at ?? null,
    statusUrl: r.status_url ?? null,
    responseUrl: r.response_url ?? null,
  };
}

export async function insertFalVideoJob(input: {
  organizationId: string;
  brandId: string;
  draftId?: string | null;
  requestId: string;
  modelId: string;
  prompt: string;
  imageUrl: string;
  requestedBy: string;
  statusUrl?: string | null;
  responseUrl?: string | null;
}): Promise<FalVideoJobRow> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = getAdminClient() as any;
  const { data, error } = await admin
    .from("fal_video_jobs")
    .insert({
      organization_id: input.organizationId,
      brand_id: input.brandId,
      draft_id: input.draftId ?? null,
      request_id: input.requestId,
      model_id: input.modelId,
      prompt: input.prompt,
      image_url: input.imageUrl,
      requested_by: input.requestedBy,
      status_url: input.statusUrl ?? null,
      response_url: input.responseUrl ?? null,
    })
    .select(SELECT_COLS)
    .single();
  if (error) throw new Error(`insertFalVideoJob: ${error.message}`);
  return rowToJob(data);
}

export async function getFalVideoJobById(
  jobId: string,
  // null = bypass tenant filter. SOLO server-side (webhook/cron), mai action user.
  organizationId: string | null,
): Promise<FalVideoJobRow | null> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = getAdminClient() as any;
  let q = admin.from("fal_video_jobs").select(SELECT_COLS).eq("id", jobId);
  if (organizationId !== null) q = q.eq("organization_id", organizationId);
  const { data, error } = await q.maybeSingle();
  if (error) throw new Error(`getFalVideoJobById: ${error.message}`);
  return data ? rowToJob(data) : null;
}

/** Ultimo job (qualsiasi stato) per una bozza. Serve alla pagina della
 * bozza per mostrare lo stato del video AI in corso dopo un reload. */
export async function getLatestFalVideoJobForDraft(
  organizationId: string,
  draftId: string,
): Promise<FalVideoJobRow | null> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = getAdminClient() as any;
  const { data, error } = await admin
    .from("fal_video_jobs")
    .select(SELECT_COLS)
    .eq("organization_id", organizationId)
    .eq("draft_id", draftId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(`getLatestFalVideoJobForDraft: ${error.message}`);
  return data ? rowToJob(data) : null;
}

/** Trova job per requestId fal. Usato dal webhook fal. Nessun tenant filter. */
export async function getFalVideoJobByRequestId(requestId: string): Promise<FalVideoJobRow | null> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = getAdminClient() as any;
  const { data, error } = await admin
    .from("fal_video_jobs")
    .select(SELECT_COLS)
    .eq("request_id", requestId)
    .maybeSingle();
  if (error) throw new Error(`getFalVideoJobByRequestId: ${error.message}`);
  return data ? rowToJob(data) : null;
}

/** Lista job pending (queued/in_progress) piu' vecchi di `olderThanSec`.
 * Usata dal cron di recovery (cross-tenant). */
export async function listPendingFalVideoJobs(olderThanSec: number = 0): Promise<FalVideoJobRow[]> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = getAdminClient() as any;
  const cutoff = new Date(Date.now() - olderThanSec * 1000).toISOString();
  const { data, error } = await admin
    .from("fal_video_jobs")
    .select(SELECT_COLS)
    .in("status", ["queued", "in_progress"])
    .lte("created_at", cutoff)
    .order("created_at", { ascending: true });
  if (error) throw new Error(`listPendingFalVideoJobs: ${error.message}`);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return ((data ?? []) as any[]).map(rowToJob);
}

/** Lista job pending per org SENZA soglia temporale: usata dagli
 * auto-recover al page load (Home / Libreria) per completare appena
 * possibile tutto cio' che non e' stato completato da webhook / after(). */
export async function listAllPendingFalVideoJobsByOrg(
  organizationId: string,
): Promise<FalVideoJobRow[]> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = getAdminClient() as any;
  const { data, error } = await admin
    .from("fal_video_jobs")
    .select(SELECT_COLS)
    .eq("organization_id", organizationId)
    .in("status", ["queued", "in_progress"])
    .order("created_at", { ascending: true })
    .limit(10);
  if (error) throw new Error(`listAllPendingFalVideoJobsByOrg: ${error.message}`);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return ((data ?? []) as any[]).map(rowToJob);
}

/** Lista job FALLITI nelle ultime N ore (Diagnostica: mostra all'Owner
 * cosa e' andato storto senza doverlo cercare nel Registro). */
export async function listFailedFalVideoJobsByOrg(
  organizationId: string,
  withinHours: number = 24,
): Promise<FalVideoJobRow[]> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = getAdminClient() as any;
  const cutoff = new Date(Date.now() - withinHours * 60 * 60 * 1000).toISOString();
  const { data, error } = await admin
    .from("fal_video_jobs")
    .select(SELECT_COLS)
    .eq("organization_id", organizationId)
    .eq("status", "failed")
    .gte("updated_at", cutoff)
    .order("updated_at", { ascending: false })
    .limit(20);
  if (error) throw new Error(`listFailedFalVideoJobsByOrg: ${error.message}`);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return ((data ?? []) as any[]).map(rowToJob);
}

/** Lista job pending per org (per Diagnostica orfani). */
export async function listPendingFalVideoJobsByOrg(
  organizationId: string,
  olderThanMinutes: number = 5,
): Promise<FalVideoJobRow[]> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = getAdminClient() as any;
  const cutoff = new Date(Date.now() - olderThanMinutes * 60 * 1000).toISOString();
  const { data, error } = await admin
    .from("fal_video_jobs")
    .select(SELECT_COLS)
    .eq("organization_id", organizationId)
    .in("status", ["queued", "in_progress"])
    .lte("created_at", cutoff)
    .order("created_at", { ascending: true });
  if (error) throw new Error(`listPendingFalVideoJobsByOrg: ${error.message}`);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return ((data ?? []) as any[]).map(rowToJob);
}

export async function updateFalVideoJobStatus(input: {
  jobId: string;
  status: FalVideoJobStatus;
  outputUrl?: string | null;
  durationSeconds?: number | null;
  errorMessage?: string | null;
  assetId?: string | null;
}): Promise<void> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = getAdminClient() as any;
  const patch: Record<string, unknown> = { status: input.status };
  if (input.outputUrl !== undefined) patch["output_url"] = input.outputUrl;
  if (input.durationSeconds !== undefined) patch["duration_seconds"] = input.durationSeconds;
  if (input.errorMessage !== undefined) patch["error_message"] = input.errorMessage;
  if (input.assetId !== undefined) patch["asset_id"] = input.assetId;
  if (input.status === "succeeded") patch["succeeded_at"] = new Date().toISOString();
  if (input.status === "failed") patch["failed_at"] = new Date().toISOString();
  const { error } = await admin.from("fal_video_jobs").update(patch).eq("id", input.jobId);
  if (error) throw new Error(`updateFalVideoJobStatus: ${error.message}`);
}
