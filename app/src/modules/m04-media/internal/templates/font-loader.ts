// Font loader per satori: legge i file WOFF direttamente da node_modules
// (@fontsource/*) invece di scaricarli da CDN a runtime. Motivo: su Vercel
// serverless il fetch da cdn.jsdelivr/unpkg può andare in timeout (8s) o
// restare pendente a lungo, causando la regressione "Da template resta in
// attesa all'infinito". Con i font nel bundle serverless il caricamento
// è O(ms) e deterministico.
//
// I pacchetti @fontsource sono in package.json come runtime deps:
// Next.js traccia i file woff e li include nell'output serverless.

import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

type FontRecord = {
  name: string;
  data: ArrayBuffer;
  weight: number;
  style: "normal" | "italic";
};

let cachedFonts: FontRecord[] | null = null;

// Risolvi il path del package in modo robusto (createRequire funziona in
// contesto ESM Next 15/16). Quando il file e' bundlato, require.resolve
// restituisce il path del file installato dentro node_modules.
import { createRequire } from "node:module";
const req = createRequire(import.meta.url);

type FontSource = {
  name: string;
  weight: number;
  style: "normal" | "italic";
  packagePath: string; // es. "@fontsource/inter/files/inter-latin-400-normal.woff"
};

const FONTS: FontSource[] = [
  {
    name: "Inter",
    weight: 400,
    style: "normal",
    packagePath: "@fontsource/inter/files/inter-latin-400-normal.woff",
  },
  {
    name: "Inter",
    weight: 700,
    style: "normal",
    packagePath: "@fontsource/inter/files/inter-latin-700-normal.woff",
  },
  {
    name: "Bricolage",
    weight: 800,
    style: "normal",
    packagePath: "@fontsource/bricolage-grotesque/files/bricolage-grotesque-latin-800-normal.woff",
  },
];

async function readFontFile(packagePath: string): Promise<ArrayBuffer> {
  // Resolve il file dentro node_modules del progetto.
  const resolved = req.resolve(packagePath);
  const buf = await readFile(resolved);
  // Node Buffer → ArrayBuffer (slice per evitare shared memory).
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  return ab as ArrayBuffer;
}

export async function loadFonts(): Promise<FontRecord[]> {
  if (cachedFonts) return cachedFonts;
  const start = Date.now();
  try {
    const loaded = await Promise.all(
      FONTS.map(async (src) => {
        const data = await readFontFile(src.packagePath);
        return { name: src.name, data, weight: src.weight, style: src.style };
      }),
    );
    cachedFonts = loaded;
    console.log("[font-loader] fonts caricati da node_modules", {
      count: loaded.length,
      ms: Date.now() - start,
    });
    return cachedFonts;
  } catch (err) {
    console.error("[font-loader] lettura fonts fallita", {
      err: err instanceof Error ? err.message : String(err),
    });
    throw new Error(
      `Caricamento font fallito: ${err instanceof Error ? err.message : "sconosciuto"}. ` +
        "Verifica che i pacchetti @fontsource/inter e @fontsource/bricolage-grotesque " +
        "siano installati nel bundle serverless.",
    );
  }
}

// Export per test (non usato in produzione, utile se serve fallback a buffer vuoto).
export function _resetFontCache(): void {
  cachedFonts = null;
}

// fileURLToPath/path import mantengono compatibility con bundler che
// riscrive `import.meta.url`.
void fileURLToPath;
void path;
