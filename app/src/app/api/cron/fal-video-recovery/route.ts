// GET /api/cron/fal-video-recovery
//
// Rete di sicurezza per i video fal.ai asincroni. Se il webhook non arriva
// (es. endpoint non raggiungibile, fal timeout proprio, token non configurato),
// questa route viene chiamata periodicamente da Vercel Cron e completa i
// job in stato "queued" o "in_progress" che hanno piu' di 2 minuti.
//
// vercel.json registra:
//   { "crons": [{ "path": "/api/cron/fal-video-recovery", "schedule": "*/2 * * * *" }] }
//
// Vercel Cron protegge le route con l'header Authorization: Bearer <CRON_SECRET>.
// Verifichiamo quello: se manca, 403.

import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { listPendingFalVideoJobs, completeFalVideoJob } from "@/modules/m04-media/server";

export const runtime = "nodejs";
export const maxDuration = 60;

/** Confronto constant-time: previene timing attack sulla comparazione del
 * secret. Entrambe le stringhe devono avere la stessa lunghezza; se no,
 * ritorna false subito. */
function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  try {
    return timingSafeEqual(Buffer.from(a), Buffer.from(b));
  } catch {
    return false;
  }
}

export async function GET(req: Request) {
  const auth = req.headers.get("authorization") ?? "";
  const cronSecret = process.env["CRON_SECRET"];
  const isProd = process.env["NODE_ENV"] === "production";
  // Fail-closed: in produzione il secret DEVE esistere ed essere matchato
  // (constant-time compare). In dev senza secret permettiamo call manuale
  // per facilitare i test locali.
  const expected = cronSecret ? `Bearer ${cronSecret}` : null;
  if (isProd) {
    if (!expected || !safeEqual(auth, expected)) {
      return NextResponse.json({ ok: false }, { status: 403 });
    }
  } else if (expected && !safeEqual(auth, expected)) {
    return NextResponse.json({ ok: false }, { status: 403 });
  }

  // Processa job pending >= 120s (2 min): abbastanza perche' il webhook
  // sia partito prima della nostra interferenza, e perche' job appena
  // creati non vengano pollati prima del tempo.
  const jobs = await listPendingFalVideoJobs(120);
  let succeeded = 0;
  let failed = 0;
  let errors = 0;
  for (const job of jobs.slice(0, 20)) {
    try {
      const r = await completeFalVideoJob(job.id);
      if (r.status === "succeeded") succeeded++;
      else if (r.status === "failed") failed++;
    } catch {
      errors++;
    }
  }
  // Non esporre jobId o message nella risposta pubblica (possibile exposure
  // di tenant data se l'auth venisse aggirata). I dettagli vanno nei logs.
  console.log("[cron/fal-video-recovery] done", {
    totalPending: jobs.length,
    succeeded,
    failed,
    errors,
  });

  // Nota: la pubblicazione Facebook e' MIGRATA a /api/cron/publish, chiamata
  // ogni 5 min da cron-job.org (il cron Vercel Hobby daily non e' abbastanza
  // frequente). Qui rimane solo fal-video-recovery.

  return NextResponse.json({
    ok: true,
    falVideo: { totalPending: jobs.length, succeeded, failed, errors },
  });
}
