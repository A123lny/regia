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
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { initWasm, Resvg } from "@resvg/resvg-wasm";
import { loadFonts } from "./font-loader";
import { renderTemplateJsx, getTemplateDefinition } from "./template-registry";
import { FORMAT_DIMENSIONS, type TemplateRenderInput } from "./template-types";

const TOTAL_TIMEOUT_MS = 30_000;

// WASM resvg caricato LAZY alla prima call. nft traccia comunque la
// readFileSync con path literal. Evitiamo module-init read per il motivo
// spiegato in font-loader.ts (ENOENT durante Next "collect page data").
let resvgReady: Promise<void> | null = null;
function ensureResvg(): Promise<void> {
  if (!resvgReady) {
    const wasm = readFileSync(join(__dirname, "fonts", "resvg.wasm"));
    resvgReady = initWasm(wasm);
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
  const start = Date.now();

  // Inizializza resvg-wasm in parallelo col caricamento font (entrambi gia'
  // in memoria nei turni successivi al cold-start).
  const [fonts] = await Promise.all([loadFonts(), ensureResvg()]);
  console.log("[renderer] init ok", { templateId, ms: Date.now() - start });

  const jsx = renderTemplateJsx(templateId, input);

  // JSX → SVG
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
      err: err instanceof Error ? err.message : String(err),
    });
    throw new Error(
      `Rendering satori fallito: ${err instanceof Error ? err.message : "sconosciuto"}. ` +
        "Spesso significa che hb.wasm (harfbuzzjs) non è presente nel bundle serverless.",
    );
  }

  // SVG → PNG via WASM (sincrono)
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
      err: err instanceof Error ? err.message : String(err),
    });
    throw new Error(
      `Conversione PNG (resvg) fallita: ${err instanceof Error ? err.message : "sconosciuto"}.`,
    );
  }

  console.log("[renderer] ok", {
    templateId,
    bytes: pngBytes.byteLength,
    totalMs: Date.now() - start,
  });
  return { pngBytes, width: dims.width, height: dims.height };
}
