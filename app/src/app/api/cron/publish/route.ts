// GET /api/cron/publish — pubblicazione programmata Facebook ogni 5 min.
//
// Vercel Hobby limita a 2 cron total, il cron Vercel gira 1x/giorno alle 03:00
// (usato dal fal-video-recovery). Per far uscire i post programmati ALLE ORE
// GIUSTE (non alle 03:00 del giorno dopo) usiamo un cron ESTERNO gratuito
// (cron-job.org) che chiama questa route ogni 5 min con
// Authorization: Bearer <CRON_SECRET>.
//
// Fail-closed in produzione: senza CRON_SECRET matchato → 403.
// In dev senza secret → ammesso per test locali (identico a fal-video-recovery).

import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { listScheduledDue } from "@/modules/m03-editorial/public";
import { publishDraftToFacebookCore } from "@/lib/meta/facebook-publish-core";

export const runtime = "nodejs";
export const maxDuration = 60;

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
  const expected = cronSecret ? `Bearer ${cronSecret}` : null;
  if (isProd) {
    if (!expected || !safeEqual(auth, expected)) {
      return NextResponse.json({ ok: false }, { status: 403 });
    }
  } else if (expected && !safeEqual(auth, expected)) {
    return NextResponse.json({ ok: false }, { status: 403 });
  }

  let fbPublished = 0;
  let fbTestPublished = 0;
  let fbFailed = 0;
  let fbErrors = 0;
  let due = 0;
  let stopped = false;
  // Budget di tempo totale per questo run. Vercel maxDuration = 60s, teniamo
  // margine di 10s per restituire la response al cron esterno.
  const DEADLINE_MS = Date.now() + 50_000;
  // Per-draft publish puo' impiegare fino a 60s (video), quindi non ha senso
  // iniziare una nuova pubblicazione se restano meno di questo budget.
  const PER_DRAFT_BUDGET_MS = 40_000;

  try {
    const list = await listScheduledDue();
    due = list.length;
    for (const row of list.slice(0, 20)) {
      // Guard: se non abbiamo abbastanza tempo residuo per una pubblicazione
      // senza rischiare il timeout Vercel, fermiamoci qui. Il prossimo tick
      // (fra 5 min) riprende dai draft rimasti. Meglio pubblicare tardi che
      // avere un lock orfano con TTL 15 min.
      const remainingMs = DEADLINE_MS - Date.now();
      if (remainingMs < PER_DRAFT_BUDGET_MS) {
        stopped = true;
        console.warn("[cron/publish] time budget exhausted, deferring remaining", {
          remainingMs,
          deferred: list.length - (fbPublished + fbTestPublished + fbFailed + fbErrors),
        });
        break;
      }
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
        console.error("[cron/publish] draft error", {
          draftId: row.draft.id,
          err: err instanceof Error ? err.message : String(err),
        });
      }
    }
    console.log("[cron/publish] done", {
      due,
      fbPublished,
      fbTestPublished,
      fbFailed,
      fbErrors,
      stopped,
    });
  } catch (err) {
    console.error("[cron/publish] top-level error", {
      err: err instanceof Error ? err.message : String(err),
    });
  }

  return NextResponse.json({
    ok: true,
    due,
    published: fbPublished,
    testPublished: fbTestPublished,
    failed: fbFailed,
    errors: fbErrors,
    stopped,
  });
}
