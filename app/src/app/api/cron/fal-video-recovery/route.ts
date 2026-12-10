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
import { listPendingFalVideoJobs } from "@/modules/m04-media/internal/fal-video-repo";
import { completeFalVideoJob } from "@/modules/m04-media/internal/fal-video-actions";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function GET(req: Request) {
  const auth = req.headers.get("authorization") ?? "";
  const cronSecret = process.env["CRON_SECRET"];
  // Se CRON_SECRET e' settato, richiedi header Authorization: Bearer <secret>.
  // Senza secret (ambienti di sviluppo), permettiamo call manuale.
  if (cronSecret && auth !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ ok: false, error: "forbidden" }, { status: 403 });
  }

  // Processa job pending >= 120s (2 min): abbastanza perche' il webhook
  // sia partito prima della nostra interferenza, e perche' job appena
  // creati non vengano pollati prima del tempo.
  const jobs = await listPendingFalVideoJobs(120);
  const results: Array<{ jobId: string; status: string; error?: string }> = [];
  for (const job of jobs.slice(0, 20)) {
    try {
      const r = await completeFalVideoJob(job.id);
      results.push({ jobId: job.id, status: r.status });
    } catch (err) {
      results.push({
        jobId: job.id,
        status: "error",
        error: err instanceof Error ? err.message : "unknown",
      });
    }
  }
  console.log("[cron/fal-video-recovery] done", { total: jobs.length, processed: results.length });
  return NextResponse.json({ ok: true, totalPending: jobs.length, processed: results });
}
