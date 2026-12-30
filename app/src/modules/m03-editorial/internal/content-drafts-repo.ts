// M03 — Repository content_drafts.
// RS-2: usa getAdminClient() wrapper Supabase, mai SDK diretto.
// Cast `as any` in linea col pattern F1.2 brand-kit-repo (tipi Supabase
// non ancora generati — debito noto, task futuro F0-b).

import { createHash } from "node:crypto";
import { getAdminClient } from "@/lib/db/admin";
import type { ContentDraft, ContentChannel, ContentDraftStatus } from "./content-drafts-types";
import { classifyTopicLabel } from "./topic-classifier";

/**
 * SHA-256 (hex) di un testo. Deve combaciare con la colonna generata lato DB
 * (generated_text_sha256 = encode(digest(coalesce(text,''),'sha256'),'hex')).
 * Usiamo questo invece di spedire il testo intero nell'URL della query
 * PostgREST (leak nei log, URL length limits).
 */
export function sha256Hex(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

// Blocco AN round 4: se il testo generato è JSON grezzo (adapter buggato
// che ha restituito l'oggetto invece del campo contenuto), estraiamo
// il campo leggibile al volo in lettura. Robusto: accetta JSON object
// e array, cerca i campi noti, fallback al testo originale.
function extractReadableText(raw: string | null): string {
  if (!raw) return "";
  const trimmed = raw.trim();
  // Fast path: non inizia con bracket → già testo.
  if (!trimmed.startsWith("{") && !trimmed.startsWith("[") && !trimmed.startsWith("```")) {
    return raw;
  }
  // Rimuovi fenced code block ```json ... ```
  let body = trimmed;
  if (body.startsWith("```")) {
    body = body.replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "").trim();
  }
  try {
    const parsed = JSON.parse(body) as unknown;
    const KEYS = ["post", "content", "text", "body", "message", "caption", "generatedText"];
    const extract = (o: unknown): string | null => {
      if (typeof o === "string") return o;
      if (!o || typeof o !== "object") return null;
      const obj = o as Record<string, unknown>;
      for (const k of KEYS) {
        const v = obj[k];
        if (typeof v === "string" && v.trim().length > 0) return v;
      }
      // Se è un array, prova il primo elemento.
      if (Array.isArray(o) && o.length > 0) return extract(o[0]);
      return null;
    };
    const text = extract(parsed);
    if (text) return text;
  } catch {
    // Non è JSON valido → lascia il raw.
  }
  return raw;
}

// Row snake_case da DB → ContentDraft camelCase.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function rowToDraft(row: any): ContentDraft {
  return {
    id: row.id,
    organizationId: row.organization_id,
    brandId: row.brand_id,
    channel: row.channel as ContentChannel,
    themeInput: row.theme_input,
    // generated_text: se è JSON grezzo, estraiamo il testo leggibile
    // (campo "post", "content", "text"...). Non invasivo: se non è JSON
    // o manca il campo, resta come è.
    generatedText: extractReadableText(row.generated_text),
    promptVersion: row.prompt_version,
    modelUsed: row.model_used,
    tokensIn: row.tokens_in,
    tokensOut: row.tokens_out,
    costUsd: Number(row.cost_usd),
    latencyMs: row.latency_ms,
    status: row.status as ContentDraftStatus,
    rejectionReason: row.rejection_reason ?? null,
    createdBy: row.created_by ?? null,
    createdAt: row.created_at,
    approvedAt: row.approved_at ?? null,
    rejectedAt: row.rejected_at ?? null,
    scheduledAt: row.scheduled_at ?? null,
    publishedAt: row.published_at ?? null,
    planBatchId: row.plan_batch_id ?? null,
    mediaAssetId: row.media_asset_id ?? null,
    topicLabel: row.topic_label ?? null,
    // Blocco AO: pubblicazione Facebook.
    publishedPlatformPostId: row.published_platform_post_id ?? null,
    publishedPermalinkUrl: row.published_permalink_url ?? null,
    publishErrorCode: row.publish_error_code ?? null,
    publishErrorMessage: row.publish_error_message ?? null,
    publishedInTest: Boolean(row.published_in_test),
    isSeed: Boolean(row.is_seed),
    manuallyRemovedAt: row.manually_removed_at ?? null,
  };
}

const SELECT_COLS =
  "id, organization_id, brand_id, channel, theme_input, generated_text, " +
  "prompt_version, model_used, tokens_in, tokens_out, cost_usd, latency_ms, " +
  "status, rejection_reason, created_by, created_at, approved_at, rejected_at, " +
  "scheduled_at, published_at, plan_batch_id, media_asset_id, topic_label, " +
  "published_platform_post_id, published_permalink_url, publish_error_code, " +
  "publish_error_message, published_in_test, is_seed, manually_removed_at";

/**
 * Tenant-scoped: filtra su organization_id per prevenire IDOR cross-tenant (RN-87).
 * Coerente con getContentDraft.
 */
export async function listContentDraftsByBrand(
  brandId: string,
  organizationId: string,
  limit: number = 20,
): Promise<ContentDraft[]> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = getAdminClient() as any;
  const { data, error } = await admin
    .from("content_drafts")
    .select(SELECT_COLS)
    .eq("brand_id", brandId)
    .eq("organization_id", organizationId)
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) throw new Error(`Errore lettura drafts: ${error.message}`);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return ((data ?? []) as any[]).map(rowToDraft);
}

/**
 * Tenant-scoped: filtra su organization_id per prevenire IDOR cross-tenant.
 * Restituisce null se il draft non esiste O appartiene a un'altra org.
 */
export async function getContentDraft(
  draftId: string,
  organizationId: string,
): Promise<ContentDraft | null> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = getAdminClient() as any;
  const { data, error } = await admin
    .from("content_drafts")
    .select(SELECT_COLS)
    .eq("id", draftId)
    .eq("organization_id", organizationId)
    .maybeSingle();
  if (error) throw new Error(`Errore lettura draft: ${error.message}`);
  return data ? rowToDraft(data) : null;
}

export type InsertDraftInput = {
  organizationId: string;
  brandId: string;
  channel: ContentChannel;
  themeInput: string;
  generatedText: string;
  promptVersion: string;
  modelUsed: string;
  tokensIn: number;
  tokensOut: number;
  costUsd: number;
  latencyMs: number;
  createdBy: string;
  planBatchId?: string; // RF-3.1: raggruppamento piano multi-post
};

export async function insertDraft(input: InsertDraftInput): Promise<ContentDraft> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = getAdminClient() as any;
  const insertRow: Record<string, unknown> = {
    organization_id: input.organizationId,
    brand_id: input.brandId,
    channel: input.channel,
    theme_input: input.themeInput,
    generated_text: input.generatedText,
    prompt_version: input.promptVersion,
    model_used: input.modelUsed,
    tokens_in: input.tokensIn,
    tokens_out: input.tokensOut,
    cost_usd: input.costUsd,
    latency_ms: input.latencyMs,
    created_by: input.createdBy,
    topic_label: classifyTopicLabel(input.themeInput),
  };
  if (input.planBatchId !== undefined) insertRow["plan_batch_id"] = input.planBatchId;
  const { data, error } = await admin
    .from("content_drafts")
    .insert(insertRow)
    .select(SELECT_COLS)
    .single();
  if (error) throw new Error(`Errore inserimento draft: ${error.message}`);
  return rowToDraft(data);
}

/**
 * Tenant-scoped: lista drafts di un piano specifico. Usato dalla vista
 * /contenuti/[slug]?planBatchId=xxx per mostrare solo le bozze del piano appena
 * generato, e dal wizard RF-3.6 per approvare 14 draft in blocco.
 */
export async function listDraftsByPlanBatch(
  organizationId: string,
  planBatchId: string,
): Promise<ContentDraft[]> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = getAdminClient() as any;
  const { data, error } = await admin
    .from("content_drafts")
    .select(SELECT_COLS)
    .eq("organization_id", organizationId)
    .eq("plan_batch_id", planBatchId)
    .order("created_at", { ascending: true });
  if (error) throw new Error(`Errore lettura piano: ${error.message}`);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return ((data ?? []) as any[]).map(rowToDraft);
}

/**
 * Transizione draft -> approved atomica, legata al contenuto letto dal revisore.
 * Tutte le guardie sono nel WHERE della UPDATE (status='draft', org=?,
 * generated_text_sha256=hash del testo letto): non c'e' finestra fra check e
 * update. Se qualcuno ha editato o approvato nel frattempo, UPDATE restituisce
 * 0 righe e segnaliamo errore. Match sull'hash per non spedire il testo pieno
 * nell'URL della richiesta.
 */
export async function markApproved(
  draftId: string,
  organizationId: string,
  reviewedText: string,
): Promise<boolean> {
  const hash = sha256Hex(reviewedText);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = getAdminClient() as any;
  const { data, error } = await admin
    .from("content_drafts")
    .update({ status: "approved", approved_at: new Date().toISOString() })
    .eq("id", draftId)
    .eq("organization_id", organizationId)
    .eq("status", "draft")
    .eq("generated_text_sha256", hash)
    .select("id")
    .maybeSingle();
  if (error) throw new Error(`Errore approvazione draft: ${error.message}`);
  return !!data;
}

export type MarkRejectedInput = {
  draftId: string;
  reason: string;
  reasonEmbedding: number[]; // array vuoto se Voyage down → salva null
};

/**
 * Transizione draft -> rejected atomica (stessa protezione TOCTOU di markApproved).
 */
export async function markRejected(input: MarkRejectedInput): Promise<boolean> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = getAdminClient() as any;
  const patch: Record<string, unknown> = {
    status: "rejected",
    rejected_at: new Date().toISOString(),
    rejection_reason: input.reason,
  };
  if (input.reasonEmbedding.length === 512) {
    // Supabase JS: pgvector accetta string "[v1,v2,...]" o array puro.
    patch["rejection_reason_embedding"] = input.reasonEmbedding;
  }
  const { data, error } = await admin
    .from("content_drafts")
    .update(patch)
    .eq("id", input.draftId)
    .eq("status", "draft")
    .select("id")
    .maybeSingle();
  if (error) throw new Error(`Errore rifiuto draft: ${error.message}`);
  return !!data;
}

export async function fetchRecentApprovedByBrand(
  brandId: string,
  limit: number = 3,
): Promise<Array<Pick<ContentDraft, "themeInput" | "generatedText">>> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = getAdminClient() as any;
  const { data, error } = await admin
    .from("content_drafts")
    .select("theme_input, generated_text")
    .eq("brand_id", brandId)
    .eq("status", "approved")
    .order("approved_at", { ascending: false })
    .limit(limit);
  if (error) throw new Error(`Errore lettura approvati: ${error.message}`);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return ((data ?? []) as any[]).map((r) => ({
    themeInput: r.theme_input as string,
    generatedText: r.generated_text as string,
  }));
}

export async function fetchSimilarRejectionsByBrand(
  brandId: string,
  themeEmbedding: number[],
  limit: number = 3,
): Promise<Array<{ themeInput: string; generatedText: string; rejectionReason: string }>> {
  if (themeEmbedding.length !== 512) return [];

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = getAdminClient() as any;
  const { data, error } = await admin.rpc("fetch_similar_rejections", {
    p_brand_id: brandId,
    p_embedding: themeEmbedding,
    p_limit: limit,
  });
  if (error) throw new Error(`Errore retrieval rifiuti: ${error.message}`);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return ((data ?? []) as any[]).map((r) => ({
    themeInput: r.theme_input as string,
    generatedText: r.generated_text as string,
    rejectionReason: r.rejection_reason as string,
  }));
}

// Anti-slot-machine: verifica che l'ultimo draft dello stesso (brand, user) sia
// più vecchio di minGapSeconds. Prima invocazione (0 draft): ritorna false.
export async function isRateLimited(
  brandId: string,
  userId: string,
  minGapSeconds: number = 10,
): Promise<boolean> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = getAdminClient() as any;
  const { data, error } = await admin
    .from("content_drafts")
    .select("created_at")
    .eq("brand_id", brandId)
    .eq("created_by", userId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(`Errore verifica rate limit: ${error.message}`);
  if (!data) return false;
  const lastMs = new Date((data as { created_at: string }).created_at).getTime();
  return Date.now() - lastMs < minGapSeconds * 1000;
}

/**
 * Tenant-scoped: passa status da 'approved' a 'scheduled' + set scheduled_at.
 * Guardia contro race: filtra su status='approved', se il draft è già in altro
 * stato ritorna null (0 righe update).
 */
export async function scheduleDraft(
  draftId: string,
  organizationId: string,
  scheduledAtIso: string,
): Promise<ContentDraft | null> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = getAdminClient() as any;
  const { data, error } = await admin
    .from("content_drafts")
    .update({ status: "scheduled", scheduled_at: scheduledAtIso })
    .eq("id", draftId)
    .eq("organization_id", organizationId)
    .eq("status", "approved")
    .select(SELECT_COLS)
    .maybeSingle();
  if (error) throw new Error(`Errore programmazione draft: ${error.message}`);
  return data ? rowToDraft(data) : null;
}

/**
 * Tenant-scoped: cambia solo scheduled_at, mantenendo status='scheduled'.
 * Usato dal drag verticale nella day-view per riprogrammare l'orario.
 * Guardia contro race: filtra su status='scheduled'.
 */
export async function rescheduleDraft(
  draftId: string,
  organizationId: string,
  scheduledAtIso: string,
): Promise<ContentDraft | null> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = getAdminClient() as any;
  const { data, error } = await admin
    .from("content_drafts")
    .update({ scheduled_at: scheduledAtIso })
    .eq("id", draftId)
    .eq("organization_id", organizationId)
    .eq("status", "scheduled")
    .select(SELECT_COLS)
    .maybeSingle();
  if (error) throw new Error(`Errore riprogrammazione draft: ${error.message}`);
  return data ? rowToDraft(data) : null;
}

/**
 * Tenant-scoped: DELETE hard di un draft. Guardia applicativa: mai eliminare
 * un draft 'published' (integrita audit — cio che e stato pubblicato non sparisce
 * dallo storico). Ritorna false se il delete non ha matchato (già eliminato o published).
 */
export async function deleteDraft(draftId: string, organizationId: string): Promise<boolean> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = getAdminClient() as any;
  const { error, count } = await admin
    .from("content_drafts")
    .delete({ count: "exact" })
    .eq("id", draftId)
    .eq("organization_id", organizationId)
    .neq("status", "published");
  if (error) throw new Error(`Errore eliminazione draft: ${error.message}`);
  return (count ?? 0) > 0;
}

/**
 * Tenant-scoped: passa status da 'scheduled' a 'approved' + azzera scheduled_at.
 * Guardia contro race: filtra su status='scheduled'.
 */
export async function unscheduleDraft(
  draftId: string,
  organizationId: string,
): Promise<ContentDraft | null> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = getAdminClient() as any;
  const { data, error } = await admin
    .from("content_drafts")
    .update({ status: "approved", scheduled_at: null })
    .eq("id", draftId)
    .eq("organization_id", organizationId)
    .eq("status", "scheduled")
    .select(SELECT_COLS)
    .maybeSingle();
  if (error) throw new Error(`Errore annullamento programmazione: ${error.message}`);
  return data ? rowToDraft(data) : null;
}

/**
 * Tenant-scoped: passa status da 'scheduled' a 'published' + set published_at = now().
 * published_at generato lato DB con now(). Guardia contro race: filtra su status='scheduled'.
 */
export async function markPublished(
  draftId: string,
  organizationId: string,
): Promise<ContentDraft | null> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = getAdminClient() as any;
  const { data, error } = await admin
    .from("content_drafts")
    .update({ status: "published", published_at: new Date().toISOString() })
    .eq("id", draftId)
    .eq("organization_id", organizationId)
    .eq("status", "scheduled")
    .select(SELECT_COLS)
    .maybeSingle();
  if (error) throw new Error(`Errore marcatura pubblicato: ${error.message}`);
  return data ? rowToDraft(data) : null;
}

/**
 * Blocco AO hardening: claim atomico per prevenire double-publish.
 * Setta publish_locked_at=NOW() se e solo se:
 *  - stato in approved/scheduled
 *  - nessun post FB già salvato
 *  - nessun lock attivo o lock scaduto (>5 min)
 * Ritorna la bozza se il claim riesce, null se qualcun altro l'ha già
 * presa in carico o se non è publishable.
 */
export async function claimDraftForFacebookPublish(input: {
  draftId: string;
  organizationId: string;
  // Blocco AR sec hardening: quando triggeredBy='cron', il claim ripete le
  // stesse condizioni di listScheduledDue (status, finestra 30min, is_seed,
  // approved_at). Previene TOCTOU: fra listScheduledDue e il claim il draft
  // potrebbe essere stato marcato seed, unapproved, o riprogrammato — senza
  // questa guard, il claim passerebbe e il post uscirebbe.
  // Per triggeredBy='user' (bottone Pubblica ora) manteniamo il contratto
  // precedente (approved/scheduled, no filtro window/seed): la UX richiede
  // pubblicare anche bozze scadute se l'Owner clicca esplicitamente.
  triggeredBy?: "user" | "cron";
}): Promise<ContentDraft | null> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = getAdminClient() as any;
  // Blocco AQ-a sec: TTL 15 min (3x l'intervallo del cron esterno a 5 min).
  // Garantisce che due esecuzioni consecutive del cron non si pestino se
  // la prima ha esaurito il timeout Vercel e ha lasciato un lock orfano:
  // la seconda aspetta che il lock scada veramente.
  const now = Date.now();
  const fifteenMinAgoIso = new Date(now - 15 * 60 * 1000).toISOString();
  let q = admin
    .from("content_drafts")
    .update({ publish_locked_at: new Date().toISOString() })
    .eq("id", input.draftId)
    .eq("organization_id", input.organizationId)
    .in("status", ["approved", "scheduled"])
    .is("published_platform_post_id", null)
    .or(`publish_locked_at.is.null,publish_locked_at.lt.${fifteenMinAgoIso}`);
  if (input.triggeredBy === "cron") {
    // Ripete le precondizioni di listScheduledDue contro TOCTOU.
    const nowIso = new Date(now).toISOString();
    const thirtyMinAgoIso = new Date(now - 30 * 60 * 1000).toISOString();
    q = q
      .eq("status", "scheduled")
      .gte("scheduled_at", thirtyMinAgoIso)
      .lte("scheduled_at", nowIso)
      .eq("is_seed", false)
      .not("approved_at", "is", null);
  }
  const { data, error } = await q.select(SELECT_COLS).maybeSingle();
  if (error) throw new Error(`Errore claim publish lock: ${error.message}`);
  return data ? rowToDraft(data) : null;
}

/** Rilascia il lock (dopo markOutcome o su errore). Idempotente. */
export async function releaseDraftFacebookPublishLock(input: {
  draftId: string;
  organizationId: string;
}): Promise<void> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = getAdminClient() as any;
  await admin
    .from("content_drafts")
    .update({ publish_locked_at: null })
    .eq("id", input.draftId)
    .eq("organization_id", input.organizationId);
}

/**
 * Blocco AO: marca una bozza pubblicata su Facebook con l'esito.
 * - Se platformPostId: success → status = 'published', salva ID + permalink.
 * - Se errorMessage: fallimento → status resta 'scheduled' o 'approved',
 *   salva codice/messaggio per diagnostica.
 * Idempotente: se la bozza ha gia' published_platform_post_id, ritorna
 * senza modificare.
 */
export async function markDraftFacebookOutcome(input: {
  draftId: string;
  organizationId: string;
  platformPostId?: string;
  permalinkUrl?: string | null;
  isTest?: boolean;
  errorCode?: string;
  errorMessage?: string;
  // Blocco AO hotfix: fallback save-light. Se true e c'e' platformPostId,
  // salviamo id/permalink/in_test SENZA toccare status/published_at. Usato
  // quando il write "pulito" ha violato un invariant e serve almeno
  // registrare che Meta ha ricevuto il post, per evitare doppia pubblicazione.
  skipStatusChange?: boolean;
  // Blocco AQ: timestamp di pubblicazione override. Usato dal "collegamento
  // manuale a post esistente" con il created_time reale dal post FB,
  // invece dell'ora del save locale.
  publishedAtIso?: string;
}): Promise<ContentDraft | null> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = getAdminClient() as any;
  const patch: Record<string, unknown> = {};
  if (input.platformPostId) {
    patch["published_platform_post_id"] = input.platformPostId;
    patch["published_permalink_url"] = input.permalinkUrl ?? null;
    patch["published_in_test"] = !!input.isTest;
    // Se abbiamo un errorMessage insieme a platformPostId, e' un save-light
    // fallback: tenerlo per debug UI. Altrimenti reset normale.
    if (input.errorMessage) {
      patch["publish_error_code"] = input.errorCode ?? null;
      patch["publish_error_message"] = input.errorMessage;
    } else {
      patch["publish_error_code"] = null;
      patch["publish_error_message"] = null;
    }
    // In modalità test manteniamo lo status corrente (approved/scheduled)
    // perche' il post NON e' pubblico. Solo il publishing REALE transita
    // a 'published'. Nel fallback save-light (skipStatusChange) lo lasciamo
    // all'eventuale valore corrente per non violare invarianti.
    if (!input.isTest && !input.skipStatusChange) {
      patch["status"] = "published";
      patch["published_at"] = input.publishedAtIso ?? new Date().toISOString();
    }
  } else if (input.errorMessage) {
    patch["publish_error_code"] = input.errorCode ?? null;
    patch["publish_error_message"] = input.errorMessage;
  }
  if (Object.keys(patch).length === 0) return null;
  // Rilasciamo sempre il lock (vedi claimDraftForFacebookPublish).
  patch["publish_locked_at"] = null;
  let q = admin
    .from("content_drafts")
    .update(patch)
    .eq("id", input.draftId)
    .eq("organization_id", input.organizationId);
  // Guard di idempotenza sul SUCCESSO: non sovrascrivere un
  // published_platform_post_id già scritto da una run concorrente.
  if (input.platformPostId) {
    q = q.is("published_platform_post_id", null);
  }
  const { data, error } = await q.select(SELECT_COLS).maybeSingle();
  if (error) throw new Error(`Errore update facebook outcome: ${error.message}`);
  return data ? rowToDraft(data) : null;
}

/**
 * Blocco AR hardening CRITICAL — "due" significa SOLO:
 *  - status='scheduled'
 *  - scheduled_at nella finestra [now-30min, now] (INCLUSA lower bound)
 *    → bozze scadute da piu' di 30 min NON vengono pubblicate: vanno a
 *       mano, listScheduledOverdue le mostra separate per riprogrammazione.
 *  - NON seed (content_drafts.is_seed = false)
 *  - NON gia' pubblicate (published_platform_post_id IS NULL)
 *  - approvazione esplicita (approved_at IS NOT NULL) — bozze promosse a
 *    scheduled senza passare da approved sono sospette.
 *  - brand del draft deve avere auto_publish_facebook_enabled = TRUE
 *    (interruttore per-marchio, OFF di default).
 *
 * Incidente 22/12/2026 12:01: la query precedente aveva solo
 * "scheduled_at <= now" e pubblicava bozze di MESI fa + dati seed.
 */
export async function listScheduledDue(): Promise<
  Array<{
    draft: ContentDraft;
    brandId: string;
    organizationId: string;
  }>
> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = getAdminClient() as any;
  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  const thirtyMinAgoIso = new Date(now - 30 * 60 * 1000).toISOString();
  const { data, error } = await admin
    .from("content_drafts")
    // join brands per filtrare auto_publish_facebook_enabled lato DB
    // + is_archived=false: un brand archiviato non deve mai pubblicare.
    .select(
      `${SELECT_COLS}, brand:brands!inner(id, auto_publish_facebook_enabled, is_archived)`,
    )
    .eq("status", "scheduled")
    .gte("scheduled_at", thirtyMinAgoIso)
    .lte("scheduled_at", nowIso)
    .is("published_platform_post_id", null)
    .eq("is_seed", false)
    .not("approved_at", "is", null)
    .eq("brand.auto_publish_facebook_enabled", true)
    .eq("brand.is_archived", false)
    .limit(50);
  if (error) throw new Error(`Errore lettura scheduled due: ${error.message}`);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return ((data ?? []) as any[]).map((row) => ({
    draft: rowToDraft(row),
    brandId: row.brand_id as string,
    organizationId: row.organization_id as string,
  }));
}

/**
 * Lista bozze "scadute": scheduled ma scheduled_at < now-30min. Tenant-scoped.
 * Non pubblicabili automaticamente — vanno rimesse in "Da approvare" a mano.
 */
export async function listScheduledOverdue(
  organizationId: string,
  maxOlderThanDays: number = 90,
): Promise<ContentDraft[]> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = getAdminClient() as any;
  const now = Date.now();
  const thirtyMinAgoIso = new Date(now - 30 * 60 * 1000).toISOString();
  const maxOldIso = new Date(now - maxOlderThanDays * 24 * 60 * 60 * 1000).toISOString();
  // Blocco AS: includiamo ANCHE le seed in "Scaduti" (badge SEED in UI).
  // Prima le escludevamo → una seed scaduta rimaneva per sempre in "In uscita"
  // senza mostrarsi come "da riprogrammare" (incoerenza osservata il 22/12
  // su bozze 0a8c8a85 Eni Cafè e 159ab114 Officina).
  const { data, error } = await admin
    .from("content_drafts")
    .select(SELECT_COLS)
    .eq("organization_id", organizationId)
    .eq("status", "scheduled")
    .lt("scheduled_at", thirtyMinAgoIso)
    .gte("scheduled_at", maxOldIso)
    .is("published_platform_post_id", null)
    .order("scheduled_at", { ascending: true })
    .limit(200);
  if (error) throw new Error(`Errore lettura scheduled overdue: ${error.message}`);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return ((data ?? []) as any[]).map(rowToDraft);
}

/**
 * Lista "In uscita": TUTTE le scheduled non pubblicate (passate e future),
 * per permettere all'Owner di vedere cosa partirebbe prima di accendere
 * l'interruttore auto-publish. Tenant-scoped.
 */
export async function listScheduledForPreview(
  organizationId: string,
): Promise<Array<ContentDraft & { brandAutoPublishEnabled: boolean; brandIsSeed: boolean }>> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = getAdminClient() as any;
  const { data, error } = await admin
    .from("content_drafts")
    .select(`${SELECT_COLS}, brand:brands!inner(auto_publish_facebook_enabled)`)
    .eq("organization_id", organizationId)
    .eq("status", "scheduled")
    .is("published_platform_post_id", null)
    .order("scheduled_at", { ascending: true })
    .limit(200);
  if (error) throw new Error(`Errore lettura scheduled preview: ${error.message}`);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return ((data ?? []) as any[]).map((row) => ({
    ...rowToDraft(row),
    brandAutoPublishEnabled: Boolean(row.brand?.auto_publish_facebook_enabled),
    brandIsSeed: Boolean(row.is_seed),
  }));
}

/**
 * Tenant-scoped: lista drafts scheduled+published del brand nel range [from, to).
 * Usato dal calendario editoriale per popolare le celle 14gg.
 */
export async function listScheduledByBrandBetween(
  brandId: string,
  organizationId: string,
  fromIsoInclusive: string,
  toIsoExclusive: string,
): Promise<ContentDraft[]> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = getAdminClient() as any;
  const { data, error } = await admin
    .from("content_drafts")
    .select(SELECT_COLS)
    .eq("brand_id", brandId)
    .eq("organization_id", organizationId)
    .in("status", ["scheduled", "published"])
    .gte("scheduled_at", fromIsoInclusive)
    .lt("scheduled_at", toIsoExclusive)
    .order("scheduled_at", { ascending: true });
  if (error) throw new Error(`Errore lettura calendario: ${error.message}`);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return ((data ?? []) as any[]).map(rowToDraft);
}

/**
 * Tenant-scoped: elenco cross-brand di drafts filtrati per stato. Include brand_slug
 * e brand_display_name via join per rendering della chip marchio nella tabella.
 * Usato dalla vista `/contenuti?status=<x>` (elenchi filtrati dalla home M12).
 */
export async function listContentDraftsByStatus(
  organizationId: string,
  status: ContentDraftStatus,
  limit: number = 100,
  brandId?: string,
): Promise<
  Array<
    ContentDraft & {
      brandSlug: string;
      brandDisplayName: string;
      brandColor: string;
    }
  >
> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = getAdminClient() as any;
  let q = admin
    .from("content_drafts")
    .select(`${SELECT_COLS}, brands!inner(slug, display_name, color, is_archived)`)
    .eq("organization_id", organizationId)
    .eq("status", status)
    .eq("brands.is_archived", false);
  if (brandId) q = q.eq("brand_id", brandId);
  const { data, error } = await q.order("created_at", { ascending: false }).limit(limit);
  if (error) throw new Error(`Errore lettura drafts per stato: ${error.message}`);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return ((data ?? []) as any[]).map((row) => ({
    ...rowToDraft(row),
    brandSlug: row.brands.slug as string,
    brandDisplayName: row.brands.display_name as string,
    brandColor: row.brands.color as string,
  }));
}

/**
 * Tenant-scoped: drafts scheduled+published cross-brand nel range [from, to).
 * Include brand slug/display_name per il calendario editoriale globale.
 */
export async function listScheduledByOrgBetween(
  organizationId: string,
  fromIsoInclusive: string,
  toIsoExclusive: string,
  brandId?: string,
): Promise<
  Array<
    ContentDraft & {
      brandSlug: string;
      brandDisplayName: string;
      brandColor: string;
    }
  >
> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = getAdminClient() as any;
  let q = admin
    .from("content_drafts")
    .select(`${SELECT_COLS}, brands!inner(slug, display_name, color, is_archived)`)
    .eq("organization_id", organizationId)
    .in("status", ["scheduled", "published"])
    .eq("brands.is_archived", false)
    .gte("scheduled_at", fromIsoInclusive)
    .lt("scheduled_at", toIsoExclusive);
  if (brandId) q = q.eq("brand_id", brandId);
  const { data, error } = await q.order("scheduled_at", { ascending: true });
  if (error) throw new Error(`Errore lettura calendario org: ${error.message}`);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return ((data ?? []) as any[]).map((row) => ({
    ...rowToDraft(row),
    brandSlug: row.brands.slug as string,
    brandDisplayName: row.brands.display_name as string,
    brandColor: row.brands.color as string,
  }));
}

/**
 * Tenant-scoped: drafts scheduled+published cross-brand in un singolo giorno locale.
 * Il range è [startOfDay, startOfDay + 24h) espresso come ISO UTC dal chiamante.
 * Usato dalla vista giorno /contenuti/calendario/[date].
 */
export async function listByOrgOnDay(
  organizationId: string,
  fromIsoInclusive: string,
  toIsoExclusive: string,
): Promise<
  Array<
    ContentDraft & {
      brandSlug: string;
      brandDisplayName: string;
      brandColor: string;
    }
  >
> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = getAdminClient() as any;
  const { data, error } = await admin
    .from("content_drafts")
    .select(`${SELECT_COLS}, brands!inner(slug, display_name, color, is_archived)`)
    .eq("organization_id", organizationId)
    .in("status", ["scheduled", "published"])
    .eq("brands.is_archived", false)
    .gte("scheduled_at", fromIsoInclusive)
    .lt("scheduled_at", toIsoExclusive)
    .order("scheduled_at", { ascending: true });
  if (error) throw new Error(`Errore lettura calendario giorno: ${error.message}`);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return ((data ?? []) as any[]).map((row) => ({
    ...rowToDraft(row),
    brandSlug: row.brands.slug as string,
    brandDisplayName: row.brands.display_name as string,
    brandColor: row.brands.color as string,
  }));
}

export type ArchiveSearchInput = {
  organizationId: string;
  query?: string; // full-text
  brandId?: string;
  status?: ContentDraftStatus;
  topicLabel?: string; // RF-12.2 filtro etichetta di argomento
  fromDateIso?: string;
  toDateIso?: string;
  limit?: number;
  offset?: number;
};

/**
 * RF-12.2 Archivio + ricerca full-text cross-brand.
 * Usa ilike su theme_input + generated_text (l'index full-text tsvector e
 * predisposto in mig ma non usato: overkill per volumi F1 <10k drafts).
 * Ordinato per created_at desc. Include brand_slug/display_name/color per la UI.
 */
export async function searchArchive(input: ArchiveSearchInput): Promise<{
  items: Array<ContentDraft & { brandSlug: string; brandDisplayName: string; brandColor: string }>;
  totalCount: number;
}> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = getAdminClient() as any;
  let q = admin
    .from("content_drafts")
    .select(`${SELECT_COLS}, brands!inner(slug, display_name, color, is_archived)`, {
      count: "exact",
    })
    .eq("organization_id", input.organizationId)
    .eq("brands.is_archived", false);

  if (input.query && input.query.trim().length > 0) {
    // RNF-1: escape backslash e doppie virgolette + wrap in double quotes.
    // Senza questo, un input tipo `foo,organization_id.neq.x` bypasserebbe
    // il filtro tenant iniettando condizioni OR nella query PostgREST.
    const escaped = input.query.trim().replace(/\\/g, "\\\\").replace(/"/g, '\\"');
    const term = `%${escaped}%`;
    q = q.or(`theme_input.ilike."${term}",generated_text.ilike."${term}"`);
  }
  if (input.brandId) q = q.eq("brand_id", input.brandId);
  if (input.status) q = q.eq("status", input.status);
  if (input.topicLabel) q = q.eq("topic_label", input.topicLabel);
  if (input.fromDateIso) q = q.gte("created_at", input.fromDateIso);
  if (input.toDateIso) q = q.lte("created_at", input.toDateIso);

  const limit = input.limit ?? 30;
  const offset = input.offset ?? 0;
  q = q.order("created_at", { ascending: false }).range(offset, offset + limit - 1);

  const { data, count, error } = await q;
  if (error) throw new Error(`Errore ricerca archivio: ${error.message}`);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const items = ((data ?? []) as any[]).map((row) => ({
    ...rowToDraft(row),
    brandSlug: row.brands.slug as string,
    brandDisplayName: row.brands.display_name as string,
    brandColor: row.brands.color as string,
  }));
  return { items, totalCount: count ?? items.length };
}

/**
 * Contatori aggregati per la Home M12 (RF-12.1). Una count per stato del pipeline
 * editoriale, tenant-scoped su organization_id. Restituisce sempre 4 numeri >= 0.
 */
export async function getContentDraftsDashboardCounts(organizationId: string): Promise<{
  draftsPending: number;
  approvedNotScheduled: number;
  scheduledUpcoming: number;
  publishedThisWeek: number;
}> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = getAdminClient() as any;
  const nowIso = new Date().toISOString();
  const in7dIso = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
  const from7dIso = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();

  const [draftsRes, approvedRes, scheduledRes, publishedRes] = await Promise.all([
    admin
      .from("content_drafts")
      .select("*", { count: "exact", head: true })
      .eq("organization_id", organizationId)
      .eq("status", "draft"),
    admin
      .from("content_drafts")
      .select("*", { count: "exact", head: true })
      .eq("organization_id", organizationId)
      .eq("status", "approved")
      .is("scheduled_at", null),
    admin
      .from("content_drafts")
      .select("*", { count: "exact", head: true })
      .eq("organization_id", organizationId)
      .eq("status", "scheduled")
      .gte("scheduled_at", nowIso)
      .lt("scheduled_at", in7dIso),
    admin
      .from("content_drafts")
      .select("*", { count: "exact", head: true })
      .eq("organization_id", organizationId)
      .eq("status", "published")
      .gte("published_at", from7dIso)
      // Blocco AS: escludi bozze MANUAL_REMOVED dal conteggio "Pubblicate":
      // sono state cancellate manualmente da FB, non sono piu' visibili.
      .or("publish_error_code.is.null,publish_error_code.neq.MANUAL_REMOVED"),
  ]);

  if (draftsRes.error) throw new Error(`Errore conteggio bozze: ${draftsRes.error.message}`);
  if (approvedRes.error)
    throw new Error(`Errore conteggio approvati: ${approvedRes.error.message}`);
  if (scheduledRes.error)
    throw new Error(`Errore conteggio programmati: ${scheduledRes.error.message}`);
  if (publishedRes.error)
    throw new Error(`Errore conteggio pubblicati: ${publishedRes.error.message}`);

  return {
    draftsPending: draftsRes.count ?? 0,
    approvedNotScheduled: approvedRes.count ?? 0,
    scheduledUpcoming: scheduledRes.count ?? 0,
    publishedThisWeek: publishedRes.count ?? 0,
  };
}

/**
 * Tenant-scoped: lista drafts in stato 'approved' e non ancora programmati (scheduled_at IS NULL).
 * Usato dal drawer laterale del calendario.
 */
export async function listApprovedNotScheduledByBrand(
  brandId: string,
  organizationId: string,
  limit: number = 50,
): Promise<ContentDraft[]> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = getAdminClient() as any;
  const { data, error } = await admin
    .from("content_drafts")
    .select(SELECT_COLS)
    .eq("brand_id", brandId)
    .eq("organization_id", organizationId)
    .eq("status", "approved")
    .is("scheduled_at", null)
    .order("approved_at", { ascending: false })
    .limit(limit);
  if (error) throw new Error(`Errore lettura approvati in attesa: ${error.message}`);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return ((data ?? []) as any[]).map(rowToDraft);
}
