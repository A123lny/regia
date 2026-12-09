// Renderer template: satori (JSX → SVG) + @resvg/resvg-js (SVG → PNG, nativo).
//
// Dopo 9 giri di debug, torno a resvg-js NATIVO (stesso che @vercel/og usa
// internamente). Il WASM aveva init-time variabile su cold-start Vercel e
// rallentava la prima chiamata >45s.
//
// serverExternalPackages: ['@resvg/resvg-js'] in next.config esclude il
// nativo (.node) dal bundle: Node lo risolve da node_modules a runtime.
//
// Font letti via readFileSync (vedi font-loader.ts). public/render-assets/
// contiene le copie referenziate.

import satori from "satori";
import { Resvg } from "@resvg/resvg-js";
import { loadFonts } from "./font-loader";
import { renderTemplateJsx, getTemplateDefinition } from "./template-registry";
import { FORMAT_DIMENSIONS, type TemplateRenderInput } from "./template-types";

const TOTAL_TIMEOUT_MS = 45_000;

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

  // Step 1: font (cached dopo la prima call)
  const fonts = await withTimeout(loadFonts(), 10_000, "loadFonts");
  const tFonts = Date.now();
  console.log("[renderer] FONTS ok", { templateId, ms: tFonts - t0, count: fonts.length });

  const jsx = renderTemplateJsx(templateId, input);

  // Step 2: JSX -> SVG via satori
  let svg: string;
  try {
    svg = await withTimeout(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      satori(jsx as any, {
        width: dims.width,
        height: dims.height,
        fonts: fonts.map((f) => ({
          name: f.name,
          data: f.data,
          weight: f.weight as 400 | 700 | 800,
          style: f.style,
        })),
      }),
      20_000,
      "satori",
    );
  } catch (err) {
    console.error("[renderer] satori failed", {
      templateId,
      msSinceFonts: Date.now() - tFonts,
      err: err instanceof Error ? err.message : String(err),
    });
    throw new Error(
      `Rendering satori fallito: ${err instanceof Error ? err.message : "sconosciuto"}.`,
    );
  }
  const tSatori = Date.now();
  console.log("[renderer] SATORI ok", { templateId, ms: tSatori - tFonts, svgBytes: svg.length });

  // Step 3: SVG -> PNG via resvg nativo (sincrono).
  let pngBytes: Uint8Array;
  try {
    const resvg = new Resvg(svg, {
      fitTo: { mode: "width", value: dims.width },
      background: "rgba(255,255,255,0)",
    });
    const png = resvg.render();
    pngBytes = new Uint8Array(png.asPng());
  } catch (err) {
    console.error("[renderer] resvg failed", {
      templateId,
      msSinceSatori: Date.now() - tSatori,
      err: err instanceof Error ? err.message : String(err),
    });
    throw new Error(
      `Conversione PNG (resvg) fallita: ${err instanceof Error ? err.message : "sconosciuto"}.`,
    );
  }
  const tResvg = Date.now();
  console.log("[renderer] DONE", {
    templateId,
    totalMs: tResvg - t0,
    breakdown: {
      fonts: tFonts - t0,
      satori: tSatori - tFonts,
      resvg: tResvg - tSatori,
    },
    pngBytes: pngBytes.byteLength,
  });
  return { pngBytes, width: dims.width, height: dims.height };
}
