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
import { listScheduledDue } from "@/modules/m03-editorial/public";
import { publishDraftToFacebookCore } from "@/app/(protected)/contenuti/[slug]/[draftId]/facebook-publish-actions";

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

  // Blocco AO: Facebook publisher integrato nello stesso cron (Vercel
  // Hobby limita a 2 cron total, già tutti usati). Il publisher processa
  // le bozze status='scheduled' con scheduled_at scaduto e brand FB
  // collegato. In modalità test del brand pubblica con published=false.
  let fbPublished = 0;
  let fbTestPublished = 0;
  let fbFailed = 0;
  let fbErrors = 0;
  try {
    const due = await listScheduledDue();
    for (const row of due.slice(0, 20)) {
      try {
        const r = await publishDraftToFacebookCore({
          draftId: row.draft.id,
          organizationId: row.organizationId,
          triggeredBy: "cron",
        });
        if (r.ok) {
          if (r.isTest) fbTestPublished++;
          else fbPublished++;
        } else {
          fbFailed++;
        }
      } catch (err) {
        fbErrors++;
        console.error("[cron/facebook-publisher] draft error", {
          draftId: row.draft.id,
          err: err instanceof Error ? err.message : String(err),
        });
      }
    }
    console.log("[cron/facebook-publisher] done", {
      due: due.length,
      fbPublished,
      fbTestPublished,
      fbFailed,
      fbErrors,
    });
  } catch (err) {
    console.error("[cron/facebook-publisher] top-level error", {
      err: err instanceof Error ? err.message : String(err),
    });
  }

  return NextResponse.json({
    ok: true,
    falVideo: { totalPending: jobs.length, succeeded, failed, errors },
    facebookPublisher: {
      published: fbPublished,
      testPublished: fbTestPublished,
      failed: fbFailed,
      errors: fbErrors,
    },
  });
}
