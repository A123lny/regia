// Renderer template: satori (JSX → SVG) + resvg (SVG → PNG).
// Blocking ~500-2000ms per template. Font cached in memoria dopo il primo call.
// Log step-by-step: in caso di fallimento in produzione, i log Vercel mostrano
// esattamente quale sub-step (fonts/satori/resvg) ha dato problema.
//
// Timeout hard di 30s per l'intera catena: oltre questa soglia il fallimento
// e' esplicito in italiano invece di restare "in attesa" come in regressione
// 2026-11-30.

import satori from "satori";
import { Resvg } from "@resvg/resvg-js";
import { loadFonts } from "./font-loader";
import { renderTemplateJsx, getTemplateDefinition } from "./template-registry";
import { FORMAT_DIMENSIONS, type TemplateRenderInput } from "./template-types";

const TOTAL_TIMEOUT_MS = 30_000;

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

  let fonts;
  try {
    fonts = await withTimeout(loadFonts(), 10_000, "Caricamento font");
  } catch (err) {
    console.error("[renderer] loadFonts failed", {
      templateId,
      err: err instanceof Error ? err.message : String(err),
    });
    throw new Error(
      `Caricamento font fallito: ${err instanceof Error ? err.message : "sconosciuto"}. ` +
        "Controlla che @fontsource/inter e @fontsource/bricolage-grotesque siano installati e tracciati dal bundler.",
    );
  }
  console.log("[renderer] fonts ok", { templateId, ms: Date.now() - start });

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
      15_000,
      "satori",
    );
  } catch (err) {
    console.error("[renderer] satori failed", {
      templateId,
      err: err instanceof Error ? err.message : String(err),
    });
    throw new Error(
      `Rendering satori fallito: ${err instanceof Error ? err.message : "sconosciuto"}. ` +
        "Spesso significa che hb.wasm (harfbuzzjs) non e' presente nel bundle serverless.",
    );
  }

  // SVG → PNG (sincrono, nessun timeout serve)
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
      `Conversione PNG (resvg) fallita: ${err instanceof Error ? err.message : "sconosciuto"}. Possibile: binary nativo @resvg/resvg-js non disponibile nel runtime.`,
    );
  }

  console.log("[renderer] ok", {
    templateId,
    bytes: pngBytes.byteLength,
    totalMs: Date.now() - start,
  });
  return { pngBytes, width: dims.width, height: dims.height };
}
