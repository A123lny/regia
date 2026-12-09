// Renderer template: ImageResponse di next/og (satori+@vercel/og).
//
// Dopo 10 giri di debug, passo a ImageResponse (next/og): e' la soluzione
// ufficialmente supportata e ottimizzata per Vercel, con caching interno
// dei font e del runtime wasm. Usa internamente @vercel/og ma con tutte
// le ottimizzazioni Next.js integrate.
//
// serverExternalPackages: ['@resvg/resvg-js'] resta per altri usi
// (al momento non chiamiamo piu' Resvg direttamente qui).

import { ImageResponse } from "next/og";
import { loadFonts } from "./font-loader";
import { renderTemplateJsx, getTemplateDefinition } from "./template-registry";
import { FORMAT_DIMENSIONS, type TemplateRenderInput } from "./template-types";

const TOTAL_TIMEOUT_MS = 50_000;

function withTimeout<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
  return Promise.race([
    p,
    new Promise<T>((_, reject) =>
      setTimeout(() => reject(new Error(`${label} ha superato ${ms / 1000}s`)), ms),
    ),
  ]);
}

export async function renderTemplateToPng(
  templateId: string,
  input: TemplateRenderInput,
): Promise<{ pngBytes: Uint8Array; width: number; height: number }> {
  return withTimeout(
    renderTemplateToPngInner(templateId, input),
    TOTAL_TIMEOUT_MS,
    `Da template "${templateId}"`,
  );
}

async function renderTemplateToPngInner(
  templateId: string,
  input: TemplateRenderInput,
): Promise<{ pngBytes: Uint8Array; width: number; height: number }> {
  const def = getTemplateDefinition(templateId);
  if (!def) throw new Error(`Template "${templateId}" non trovato`);

  const dims = FORMAT_DIMENSIONS[def.format];
  const t0 = Date.now();
  console.log("[renderer] START", { templateId, fmt: def.format, dims });

  // Font (cached in memoria dopo la prima call)
  const fonts = await withTimeout(loadFonts(), 10_000, "loadFonts");
  const tFonts = Date.now();
  console.log("[renderer] FONTS ok", { templateId, ms: tFonts - t0, count: fonts.length });

  const jsx = renderTemplateJsx(templateId, input);

  // ImageResponse: satori -> PNG in un singolo step, con il runtime
  // @vercel/og ottimizzato e cached a modulo da Next.js.
  let img: ImageResponse;
  try {
    img = new ImageResponse(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      jsx as any,
      {
        width: dims.width,
        height: dims.height,
        fonts: fonts.map((f) => ({
          name: f.name,
          data: f.data,
          weight: f.weight as 400 | 700 | 800,
          style: f.style,
        })),
        // Debug off per non inquinare logs.
        debug: false,
      },
    );
  } catch (err) {
    console.error("[renderer] ImageResponse ctor failed", {
      templateId,
      err: err instanceof Error ? err.message : String(err),
    });
    throw new Error(
      `Rendering fallito nella costruzione ImageResponse: ${err instanceof Error ? err.message : "sconosciuto"}.`,
    );
  }

  // Estrai gli ArrayBuffer (ImageResponse e' un Response).
  let pngBytes: Uint8Array;
  try {
    const arrayBuffer = await withTimeout(img.arrayBuffer(), 35_000, "ImageResponse.arrayBuffer");
    pngBytes = new Uint8Array(arrayBuffer);
  } catch (err) {
    console.error("[renderer] ImageResponse arrayBuffer failed", {
      templateId,
      msSinceFonts: Date.now() - tFonts,
      err: err instanceof Error ? err.message : String(err),
    });
    throw new Error(
      `Rendering immagine fallito: ${err instanceof Error ? err.message : "sconosciuto"}.`,
    );
  }
  const tDone = Date.now();
  console.log("[renderer] DONE", {
    templateId,
    totalMs: tDone - t0,
    breakdown: {
      fonts: tFonts - t0,
      render: tDone - tFonts,
    },
    pngBytes: pngBytes.byteLength,
  });
  return { pngBytes, width: dims.width, height: dims.height };
}
