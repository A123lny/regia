// Font loader per satori: legge i file WOFF dai pacchetti @fontsource/*
// usando path.join(process.cwd(), "node_modules/...") invece di
// require.resolve/createRequire. Next/Turbopack NON supporta
// require.resolve con path dinamico (errore "Cannot find module as
// expression is too dynamic"); fs.readFile con path costruito a runtime
// non e' invece analizzato staticamente dal bundler e funziona a patto
// che i file siano presenti sul disco serverless.
//
// outputFileTracingIncludes in next.config garantisce che i .woff
// vengano copiati nel deploy serverless accanto a node_modules/.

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
  // Relativo a node_modules/. Mantengo PATH STATICHE in fondo al file
  // (costanti) per non confondere il bundler con interpolazioni.
  subPath: string;
};

const FONTS: FontSource[] = [
  {
    name: "Inter",
    weight: 400,
    style: "normal",
    subPath: "@fontsource/inter/files/inter-latin-400-normal.woff",
  },
  {
    name: "Inter",
    weight: 700,
    style: "normal",
    subPath: "@fontsource/inter/files/inter-latin-700-normal.woff",
  },
  {
    name: "Bricolage",
    weight: 800,
    style: "normal",
    subPath: "@fontsource/bricolage-grotesque/files/bricolage-grotesque-latin-800-normal.woff",
  },
];

async function readFontFile(subPath: string): Promise<ArrayBuffer> {
  const fullPath = path.join(process.cwd(), "node_modules", subPath);
  const buf = await readFile(fullPath);
  // Node Buffer → ArrayBuffer senza shared memory.
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
}

export async function loadFonts(): Promise<FontRecord[]> {
  if (cachedFonts) return cachedFonts;
  const start = Date.now();
  try {
    const loaded = await Promise.all(
      FONTS.map(async (src) => {
        const data = await readFontFile(src.subPath);
        return { name: src.name, data, weight: src.weight, style: src.style };
      }),
    );
    cachedFonts = loaded;
    console.log("[font-loader] fonts caricati da node_modules", {
      count: loaded.length,
      ms: Date.now() - start,
      cwd: process.cwd(),
    });
    return cachedFonts;
  } catch (err) {
    console.error("[font-loader] lettura fonts fallita", {
      cwd: process.cwd(),
      err: err instanceof Error ? err.message : String(err),
    });
    throw new Error(
      `Caricamento font fallito: ${err instanceof Error ? err.message : "sconosciuto"}. ` +
        "Verifica che @fontsource/inter e @fontsource/bricolage-grotesque siano installati " +
        "e che outputFileTracingIncludes in next.config includa i file .woff.",
    );
  }
}

export function _resetFontCache(): void {
  cachedFonts = null;
}
