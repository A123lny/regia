// Font loader per satori. Strategia definitiva dopo 4 tentativi falliti:
//
//   1. readFileSync con path literal join(__dirname, "fonts", "<nome>.woff")
//      viene analizzato staticamente da @vercel/nft e i file sono copiati
//      nel bundle serverless.
//   2. I .woff sono COLOCATI nel modulo (./fonts/) accanto a questo .ts.
//      Niente public/, niente process.cwd(), niente percorsi dinamici.
//   3. La lettura e' LAZY (al primo loadFonts()), non al module-init, per
//      evitare ENOENT durante la fase "collect page data" di Next build
//      (dove __dirname viene virtualizzato a C:\ROOT\... e i file non ci
//      sono). A runtime su Vercel, __dirname e' il path reale e i file
//      sono li' grazie al tracing nft.
//   4. Il risultato e' cacheato dopo la prima call: una sola lettura per
//      lifetime del container serverless.

import { readFileSync } from "node:fs";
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

export async function loadFonts(): Promise<FontRecord[]> {
  if (cached) return cached;
  const dir = join(__dirname, "fonts");
  // ⚠️  I 3 path sono LETTERALI (join con string literals). @vercel/nft
  // traccia ciascuna readFileSync separatamente e copia i file nel
  // bundle. NON refactorare in loop con variable path: la trace si rompe.
  const INTER_400 = toArrayBuffer(readFileSync(join(dir, "inter-400.woff")));
  const INTER_700 = toArrayBuffer(readFileSync(join(dir, "inter-700.woff")));
  const BRICOLAGE_800 = toArrayBuffer(readFileSync(join(dir, "bricolage-800.woff")));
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
