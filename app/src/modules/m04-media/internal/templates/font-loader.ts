// Font loader per satori. Strategia dopo 7 cicli di debug su Vercel:
//
// Multi-path lookup: proviamo i file in piu' posizioni possibili, prima
// quella che "dovrebbe" funzionare (process.cwd()/public/render-assets)
// e poi fallback (__dirname colocati, process.cwd()/.../fonts).
//
// La readFileSync PRIMA funzionante vince. Un fs.existsSync log dira'
// nei Vercel logs quale path ha trovato il file — info diagnostica
// essenziale per capire perche' i giri precedenti fallivano.
//
// Vedi anche next.config.ts outputFileTracingIncludes che forza
// l'inclusione di public/render-assets/** nel bundle della funzione.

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

// Candidate path per un singolo file. Ordine: public (preferito perche'
// gestito nativamente da Vercel), poi i colocati accanto al codice.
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
      // Solo il primo file scopre il path valido: log una volta.
      if (!logged) {
        console.log("[font-loader] path trovato", { winner: p, cwd: process.cwd() });
        logged = true;
      }
      return readFileSync(p);
    }
  }
  console.error("[font-loader] nessun path valido", { fileName, tried, cwd: process.cwd() });
  throw new Error(
    `File renderer "${fileName}" non trovato in nessun percorso candidato. Deploy incompleto.`,
  );
}

export async function loadFonts(): Promise<FontRecord[]> {
  if (cached) return cached;
  // Path literal: nft dovrebbe tracciare questi 3 file. outputFileTracingIncludes
  // raddoppia la garanzia che finiscano nel bundle della funzione.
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

/** Esposto per il renderer: stesso multi-path lookup per resvg.wasm. */
export function readResvgWasm(): Buffer {
  return readWithFallback("resvg.wasm");
}

export function _resetFontCache(): void {
  cached = null;
}
