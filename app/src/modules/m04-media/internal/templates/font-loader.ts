// Font loader per satori: legge i file WOFF da public/fonts/ via fs.readFile.
// next.config.ts outputFileTracingIncludes forza la copia di public/fonts/**
// nel bundle della funzione serverless Vercel (contrariamente a quanto
// documentato, public/ NON e' automaticamente tracciato).
//
// Resilienza: proviamo piu' candidate path (cwd/public, __dirname+../..).
// Timeout hard per singolo file (5s): se il bundle non ha il font, invece
// di appendersi all'infinito buttiamo un errore chiaro entro 5s.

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

const SINGLE_FILE_TIMEOUT_MS = 5_000;

function candidatePaths(fileName: string): string[] {
  // Su Vercel serverless `process.cwd()` e' /var/task (root della funzione).
  // In dev e' la root del repo (app/). outputFileTracingIncludes copia
  // public/fonts/ in /var/task/public/fonts/ in prod.
  const cwd = process.cwd();
  return [
    path.join(cwd, "public", "fonts", fileName),
    path.join(cwd, "app", "public", "fonts", fileName),
    // Fallback cintura+bretelle: percorso relativo al modulo stesso.
    // dirname(questo file in prod) = .next/server/.../font-loader.js
    // => sali di qualche livello fino a trovare public/.
    path.join(__dirname, "..", "..", "..", "..", "..", "public", "fonts", fileName),
  ];
}

async function readFontFile(fileName: string): Promise<ArrayBuffer> {
  const paths = candidatePaths(fileName);
  const errors: string[] = [];
  for (const p of paths) {
    try {
      const buf = await Promise.race([
        readFile(p),
        new Promise<never>((_, reject) =>
          setTimeout(
            () => reject(new Error(`timeout ${SINGLE_FILE_TIMEOUT_MS}ms`)),
            SINGLE_FILE_TIMEOUT_MS,
          ),
        ),
      ]);
      return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
    } catch (err) {
      errors.push(`${p}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  throw new Error(
    `Font "${fileName}" non trovato in nessun percorso. Tentativi: ${errors.join(" | ")}`,
  );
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
    console.log("[font-loader] fonts caricati", {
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
      `Caricamento font fallito: ${err instanceof Error ? err.message : "sconosciuto"}`,
    );
  }
}

export function _resetFontCache(): void {
  cachedFonts = null;
}
