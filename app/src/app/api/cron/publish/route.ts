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
  try {
    const list = await listScheduledDue();
    due = list.length;
    for (const row of list.slice(0, 20)) {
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
  });
}
