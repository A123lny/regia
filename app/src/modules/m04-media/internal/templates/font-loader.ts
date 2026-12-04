// Font loader per satori: legge i file WOFF da public/fonts/ (committati
// nel repo) via fs.readFile. public/ e' SEMPRE presente nel deploy
// serverless Vercel e non richiede configurazione extra (niente
// outputFileTracingIncludes, niente @fontsource, niente CDN).
//
// Perche' NON @fontsource/* via require.resolve o path dinamici:
// Turbopack/Next bundler rifiuta "require with expression too dynamic"
// e Vercel output tracer non copiava sempre i .woff accanto al codice.
// Perche' NON import statico degli .woff: in Next danno un URL
// (path pubblico), non il buffer che serve a satori.
// Perche' NON CDN jsdelivr: timeout su cold-start, poll pendente >2min.

import { readFile } from "node:fs/promises";
import path from "node:path";

type FontRecord = {
  name: string;
  data: ArrayBuffer;
  weight: number;
  style: "normal" | "italic";
};

let cachedFonts: FontRecord[] | null = null;

type FontSource = {
  name: string;
  weight: number;
  style: "normal" | "italic";
  fileName: string; // in public/fonts/
};

// Nomi file hardcoded: il bundler NON interpola, path statico sul disco.
const FONTS: FontSource[] = [
  { name: "Inter", weight: 400, style: "normal", fileName: "inter-400.woff" },
  { name: "Inter", weight: 700, style: "normal", fileName: "inter-700.woff" },
  { name: "Bricolage", weight: 800, style: "normal", fileName: "bricolage-800.woff" },
];

async function readFontFile(fileName: string): Promise<ArrayBuffer> {
  const fullPath = path.join(process.cwd(), "public", "fonts", fileName);
  const buf = await readFile(fullPath);
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
}

export async function loadFonts(): Promise<FontRecord[]> {
  if (cachedFonts) return cachedFonts;
  const start = Date.now();
  try {
    const loaded = await Promise.all(
      FONTS.map(async (src) => {
        const data = await readFontFile(src.fileName);
        return { name: src.name, data, weight: src.weight, style: src.style };
      }),
    );
    cachedFonts = loaded;
    console.log("[font-loader] fonts caricati da public/fonts", {
      count: loaded.length,
      ms: Date.now() - start,
    });
    return cachedFonts;
  } catch (err) {
    console.error("[font-loader] lettura fonts fallita", {
      cwd: process.cwd(),
      err: err instanceof Error ? err.message : String(err),
    });
    throw new Error(
      `Caricamento font fallito: ${err instanceof Error ? err.message : "sconosciuto"}. ` +
        "I file in public/fonts/ non sono raggiungibili dal runtime serverless.",
    );
  }
}

export function _resetFontCache(): void {
  cachedFonts = null;
}
