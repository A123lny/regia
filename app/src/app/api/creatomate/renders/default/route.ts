// POST /api/creatomate/renders/default — avvia render con RenderScript inline
// (nessun template preregistrato richiesto). Body:
//   { brandId, draftId?, variant, shortTitle, body, ctaText? }

import { NextResponse } from "next/server";
import {
  startCreatomateDefaultRender,
  type DefaultVariant,
} from "@/modules/m15-creatomate/public";

function isVariant(s: unknown): s is DefaultVariant {
  return (
    s === "square_post" ||
    s === "story_reel" ||
    s === "poster_a4" ||
    s === "reel_15s_multi" ||
    s === "spot_15s_premium"
  );
}

export async function POST(req: Request) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "Richiesta non valida." }, { status: 400 });
  }
  const b = body as {
    brandId?: unknown;
    draftId?: unknown;
    variant?: unknown;
    shortTitle?: unknown;
    body?: unknown;
    ctaText?: unknown;
    // Reel multi-clip extras.
    clipAssetIds?: unknown;
    musicKey?: unknown;
    enableSubtitles?: unknown;
    priceOrOffer?: unknown;
  };
  if (typeof b.brandId !== "string" || !b.brandId) {
    return NextResponse.json({ ok: false, error: "brandId mancante." }, { status: 400 });
  }
  if (!isVariant(b.variant)) {
    return NextResponse.json({ ok: false, error: "variant non valida." }, { status: 400 });
  }
  const shortTitle = typeof b.shortTitle === "string" ? b.shortTitle : "";
  const txt = typeof b.body === "string" ? b.body : "";
  if (!shortTitle.trim()) {
    return NextResponse.json({ ok: false, error: "Titolo mancante." }, { status: 400 });
  }
  // Extra per reel_15s_multi: array di assetId Libreria.
  const clipAssetIds =
    Array.isArray(b.clipAssetIds) && b.clipAssetIds.every((x) => typeof x === "string")
      ? (b.clipAssetIds as string[])
      : [];
  if (b.variant === "reel_15s_multi" && clipAssetIds.length < 2) {
    return NextResponse.json(
      { ok: false, error: "Reel 15s multi-clip richiede almeno 2 media." },
      { status: 400 },
    );
  }
  if (b.variant === "spot_15s_premium" && clipAssetIds.length < 1) {
    return NextResponse.json(
      { ok: false, error: "Spot 15s premium richiede almeno 1 media." },
      { status: 400 },
    );
  }
  const result = await startCreatomateDefaultRender({
    brandId: b.brandId,
    ...(typeof b.draftId === "string" && b.draftId ? { draftId: b.draftId } : {}),
    variant: b.variant,
    shortTitle,
    body: txt,
    ...(typeof b.ctaText === "string" && b.ctaText.trim() ? { ctaText: b.ctaText } : {}),
    ...(clipAssetIds.length > 0 && { clipAssetIds }),
    // musicKey e' un preset id ("upbeat" | ...). URL NON accettati dal client:
    // il server risolve l'URL dalla allowlist REEL_MUSIC_PRESETS (anti-SSRF).
    ...(typeof b.musicKey === "string" && b.musicKey.trim() ? { musicKey: b.musicKey } : {}),
    ...(typeof b.enableSubtitles === "boolean" && { enableSubtitles: b.enableSubtitles }),
    ...(typeof b.priceOrOffer === "string" && b.priceOrOffer.trim()
      ? { priceOrOffer: b.priceOrOffer }
      : {}),
  });
  if (!result.ok) return NextResponse.json(result, { status: 400 });
  return NextResponse.json(result);
}
