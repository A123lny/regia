// Font loader per satori. Strategia finale (dopo 9 giri):
//
// 1. Font .woff colocati in src/modules/m04-media/.../fonts/ e duplicati
//    in app/public/render-assets/ (cintura+bretelle).
// 2. Multi-path lookup: process.cwd()/public/render-assets, poi
//    __dirname/fonts, poi src/modules/.../fonts (dev).
// 3. Lettura SYNC lazy al primo loadFonts() — risultato cached.
// 4. Log diagnostico one-shot "[font-loader] path trovato { winner, cwd }".
//
// Nota Blocco Y: rimosso readResvgWasm. Il renderer ora usa @resvg/resvg-js
// nativo (serverExternalPackages). Non serve piu' leggere il .wasm.

import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

type FontRecord = {
  name: string;
  data: ArrayBuffer;
  weight: number;
  style: "normal" | "italic";
};

function toArrayBuffer(buf: Buffer): ArrayBuffer {
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
}

let cached: FontRecord[] | null = null;
let logged = false;

function candidatePaths(fileName: string): string[] {
  const cwd = process.cwd();
  return [
    join(cwd, "public", "render-assets", fileName),
    join(cwd, "app", "public", "render-assets", fileName),
    join(__dirname, "fonts", fileName),
    join(cwd, "src", "modules", "m04-media", "internal", "templates", "fonts", fileName),
  ];
}

function readWithFallback(fileName: string): Buffer {
  const paths = candidatePaths(fileName);
  const tried: Array<{ path: string; exists: boolean }> = [];
  for (const p of paths) {
    const ok = existsSync(p);
    tried.push({ path: p, exists: ok });
    if (ok) {
      if (!logged) {
        console.log("[font-loader] path trovato", { winner: p, cwd: process.cwd() });
        logged = true;
      }
      return readFileSync(p);
    }
  }
  console.error("[font-loader] nessun path valido", { fileName, tried, cwd: process.cwd() });
  throw new Error(`Font "${fileName}" non trovato in nessun percorso. Deploy incompleto.`);
}

export async function loadFonts(): Promise<FontRecord[]> {
  if (cached) return cached;
  const INTER_400 = toArrayBuffer(readWithFallback("inter-400.woff"));
  const INTER_700 = toArrayBuffer(readWithFallback("inter-700.woff"));
  const BRICOLAGE_800 = toArrayBuffer(readWithFallback("bricolage-800.woff"));
  cached = [
    { name: "Inter", data: INTER_400, weight: 400, style: "normal" },
    { name: "Inter", data: INTER_700, weight: 700, style: "normal" },
    { name: "Bricolage", data: BRICOLAGE_800, weight: 800, style: "normal" },
  ];
  return cached;
}

export function _resetFontCache(): void {
  cached = null;
}
