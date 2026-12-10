// POST /api/fal/video-webhook?token=<FAL_WEBHOOK_SECRET>
//
// Riceve il completamento asincrono da fal.ai (image-to-video + text-to-video).
// Payload tipico fal.ai webhook:
//   { request_id: string, gateway_request_id?: string, status: "OK"|"ERROR",
//     payload?: { video?: { url } | ... }, error?: ... }
//
// Verifica token in query string (shared secret). Non ispezioniamo la firma
// HMAC perche' fal.ai non pubblica uno schema stabile pubblico: lo shared
// secret in URL e' bastevole perche':
//  - il token e' lungo (>=24 char), server-generated
//  - il webhook payload contiene comunque solo un request_id che DOBBIAMO
//    gia' avere nel nostro DB (altrimenti ignoriamo). Nessun side-effect
//    forzabile da un attaccante che non abbia un request_id valido.

import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { getFalVideoJobByRequestId } from "@/modules/m04-media/internal/fal-video-repo";
import { completeFalVideoJob } from "@/modules/m04-media/internal/fal-video-core";

export const runtime = "nodejs";
// Il completamento scarica il video (puo' essere 10-40MB) e lo salva su
// storage. 60s bastano per video fino a ~50MB su rete Vercel.
export const maxDuration = 60;

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  try {
    return timingSafeEqual(Buffer.from(a), Buffer.from(b));
  } catch {
    return false;
  }
}

export async function POST(req: Request) {
  const url = new URL(req.url);
  const token = url.searchParams.get("token") ?? "";
  const expected = process.env["FAL_WEBHOOK_SECRET"];
  if (!expected) {
    console.error("[fal-webhook] FAL_WEBHOOK_SECRET non configurato");
    return NextResponse.json({ ok: false }, { status: 500 });
  }
  if (!safeEqual(token, expected)) {
    console.warn("[fal-webhook] token invalido");
    return NextResponse.json({ ok: false }, { status: 403 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "bad_json" }, { status: 400 });
  }
  const b = body as { request_id?: unknown; gateway_request_id?: unknown; status?: unknown };
  const requestId =
    typeof b.request_id === "string"
      ? b.request_id
      : typeof b.gateway_request_id === "string"
        ? b.gateway_request_id
        : null;
  if (!requestId) {
    console.warn("[fal-webhook] request_id mancante", { body: JSON.stringify(body).slice(0, 500) });
    return NextResponse.json({ ok: false, error: "missing_request_id" }, { status: 400 });
  }

  const job = await getFalVideoJobByRequestId(requestId);
  if (!job) {
    // Non e' un nostro job: ignora silenziosamente (potrebbe essere un test
    // o un replay vecchio dopo rotazione token).
    console.warn("[fal-webhook] job non trovato per requestId", { requestId });
    return NextResponse.json({ ok: true, ignored: "unknown_request_id" });
  }

  console.log("[fal-webhook] received", { requestId, jobId: job.id, falStatus: b.status });

  // completeFalVideoJob si occupa di: poll fal per lo stato definitivo
  // (il webhook body non ha sempre l'URL del video — e' piu' robusto
  // ri-pollare), scaricare, salvare, allegare, aggiornare DB.
  try {
    const r = await completeFalVideoJob(job.id);
    return NextResponse.json({ ok: true, status: r.status });
  } catch (err) {
    console.error("[fal-webhook] complete error", {
      requestId,
      jobId: job.id,
      err: err instanceof Error ? err.message : String(err),
    });
    return NextResponse.json({ ok: false, error: "complete_failed" }, { status: 500 });
  }
}
