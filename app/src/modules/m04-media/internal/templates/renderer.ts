// Renderer template: satori (JSX → SVG) + resvg-WASM (SVG → PNG).
//
// Scelte architetturali dopo 4 cicli di debug su Vercel serverless:
//
//   - FONT: letti con readFileSync a module-init (vedi font-loader.ts).
//     @vercel/nft traccia staticamente le call con path literal.
//
//   - RESVG: usiamo @resvg/resvg-wasm NON @resvg/resvg-js.
//     Il nativo (.node) non e' affidabile sui runtime Vercel (crash
//     silenzioso al load, nessuna rejection intercettabile). Il WASM
//     e' deterministico: il .wasm e' un file dati come un font, e viene
//     tracciato nel bundle allo stesso modo.
//
//   - TIMEOUT: 30s totali, 20s satori. Se un budget si sfora, fallimento
//     esplicito in italiano invece di hang silenzioso lato UI.

import satori from "satori";
import { initWasm, Resvg } from "@resvg/resvg-wasm";
import { loadFonts, readResvgWasm } from "./font-loader";
import { renderTemplateJsx, getTemplateDefinition } from "./template-registry";
import { FORMAT_DIMENSIONS, type TemplateRenderInput } from "./template-types";

const TOTAL_TIMEOUT_MS = 30_000;

// WASM resvg caricato LAZY alla prima call via multi-path lookup (vedi
// font-loader.ts). Evitiamo module-init read per non rompere Next
// "collect page data" (__dirname virtualizzato in C:\ROOT\...).
let resvgReady: Promise<void> | null = null;
function ensureResvg(): Promise<void> {
  if (!resvgReady) {
    resvgReady = initWasm(readResvgWasm());
  }
  return resvgReady;
}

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

  // Step 1: font
  const fonts = await withTimeout(loadFonts(), 8_000, "loadFonts");
  const tFonts = Date.now();
  console.log("[renderer] FONTS ok", { templateId, ms: tFonts - t0, count: fonts.length });

  // Step 2: resvg wasm init (promise cached a modulo: solo 1a volta e' costoso)
  await withTimeout(ensureResvg(), 10_000, "initWasm resvg");
  const tWasm = Date.now();
  console.log("[renderer] WASM ok", { templateId, ms: tWasm - tFonts });

  const jsx = renderTemplateJsx(templateId, input);

  // Step 3: JSX -> SVG via satori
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
      15_000,
      "satori",
    );
  } catch (err) {
    console.error("[renderer] satori failed", {
      templateId,
      msSinceWasm: Date.now() - tWasm,
      err: err instanceof Error ? err.message : String(err),
    });
    throw new Error(
      `Rendering satori fallito: ${err instanceof Error ? err.message : "sconosciuto"}. ` +
        "Spesso significa che hb.wasm (harfbuzzjs) non è presente nel bundle serverless.",
    );
  }
  const tSatori = Date.now();
  console.log("[renderer] SATORI ok", { templateId, ms: tSatori - tWasm, svgBytes: svg.length });

  // Step 4: SVG -> PNG via resvg wasm (sincrono)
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
      wasm: tWasm - tFonts,
      satori: tSatori - tWasm,
      resvg: tResvg - tSatori,
    },
    pngBytes: pngBytes.byteLength,
  });
  return { pngBytes, width: dims.width, height: dims.height };
}
