"use server";

// Test di connessione per i servizi esterni. Ogni test fa una chiamata reale
// MINIMA (zero costo quando possibile) e ritorna { ok, message } leggibile IT.
//
// Nessuna chiave è esposta al client: le chiamate vivono tutte server-side.
// Nota: maxDuration è sul page.tsx di /impostazioni/diagnostica (gia' 60s).

import { getSessionOrRedirect } from "@/lib/auth/session";
import { getAdminClient } from "@/lib/db/admin";
import { requireCapability } from "@/lib/auth/permissions";

export type DiagResult = { ok: boolean; message: string };

async function requireOwner() {
  const session = await getSessionOrRedirect();
  requireCapability(session, "team.manage");
  return session;
}

// ─────────────────────────────────────────────────────────────── Gemini
// Test identico al percorso reale: usa lo STESSO wrapper (@/lib/ai/gemini)
// e lo STESSO SDK (@google/genai) che il robottino e i generatori usano in
// produzione. Chiamata minima (~10 token out, free tier). Se la chiave
// funziona qui, funziona anche lì; se fallisce, l'errore è lo stesso che
// vedresti nel flusso reale.
export async function testGeminiAction(): Promise<DiagResult> {
  await requireOwner();
  const key = process.env["GEMINI_API_KEY"];
  if (!key || !key.trim()) {
    return { ok: false, message: "Chiave Gemini non impostata (GEMINI_API_KEY)." };
  }
  try {
    const { generateText } = await import("@/lib/ai/gemini");
    const r = await generateText({
      systemPrompt: "Reply with exactly: OK",
      userMessage: "ping",
      maxTokens: 10,
      responseMimeType: "text/plain",
    });
    if (!r.text || r.text.trim().length === 0) {
      return { ok: false, message: "Gemini ha risposto vuoto." };
    }
    return {
      ok: true,
      message: `Connessione OK — risposta ricevuta (${r.model}, ${r.tokensOut} tok, ${r.latencyMs}ms).`,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    // Il wrapper lancia AiConfigError, AiRateLimitError, ecc. — i messaggi
    // sono già in italiano (vedi gemini.ts). Li propaghiamo tali e quali.
    return { ok: false, message: msg };
  }
}

// ─────────────────────────────────────────────────────────────── fal.ai
// Test AUTENTICATO a costo zero: GET status di un request_id dummy sulla
// coda flux/schnell. Risposte attese:
//   401/403   → chiave non valida o revocata
//   402       → crediti esauriti
//   404       → chiave VALIDA (request non esiste, ma l'auth è OK) ✓
//   429       → rate limit temporaneo
//   5xx/time  → fal down
export async function testFalAction(): Promise<DiagResult> {
  await requireOwner();
  const key = process.env["FAL_KEY"];
  if (!key || !key.trim()) {
    return { ok: false, message: "Chiave fal.ai non impostata (FAL_KEY)." };
  }
  const dummyId = "00000000-0000-0000-0000-000000000000";
  try {
    const res = await fetch(
      `https://queue.fal.run/fal-ai/flux/schnell/requests/${dummyId}/status`,
      {
        method: "GET",
        headers: { Authorization: `Key ${key}` },
        signal: AbortSignal.timeout(10_000),
      },
    );
    const text = await res.text().catch(() => "");
    const bodyLower = text.toLowerCase();
    if (res.status === 401) {
      return { ok: false, message: "Chiave fal.ai non valida o scaduta (401)." };
    }
    if (res.status === 403) {
      if (bodyLower.includes("balance") || bodyLower.includes("credit")) {
        return { ok: false, message: "fal.ai: credito esaurito (403 balance)." };
      }
      if (bodyLower.includes("locked") || bodyLower.includes("suspended")) {
        return { ok: false, message: "Account fal.ai bloccato o sospeso (403)." };
      }
      return { ok: false, message: "Accesso fal.ai negato (403). Verifica la chiave." };
    }
    if (res.status === 402) {
      return { ok: false, message: "fal.ai: pagamento richiesto / credito esaurito (402)." };
    }
    if (res.status === 429) {
      return { ok: false, message: "fal.ai: troppe richieste (429). Riprova fra poco." };
    }
    if (res.status === 404) {
      return {
        ok: true,
        message:
          "Connessione OK — chiave fal.ai autenticata (404 su dummy ID è il risultato atteso).",
      };
    }
    if (res.status >= 500) {
      return { ok: false, message: `fal.ai ha risposto con errore server ${res.status}.` };
    }
    return { ok: true, message: `Connessione OK — fal.ai raggiungibile (status ${res.status}).` };
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      return { ok: false, message: "fal.ai: timeout di 10 secondi superato." };
    }
    return {
      ok: false,
      message: `Errore di rete verso fal.ai: ${err instanceof Error ? err.message : "sconosciuto"}.`,
    };
  }
}

// ─────────────────────────────────────────────────────────────── Creatomate
export async function testCreatomateAction(): Promise<DiagResult> {
  await requireOwner();
  const key = process.env["CREATOMATE_API_KEY"];
  if (!key || !key.trim()) {
    return { ok: false, message: "Chiave Creatomate non impostata (CREATOMATE_API_KEY)." };
  }
  try {
    // GET /v2/templates è il più leggero: lista template del progetto.
    // Zero credito consumato.
    const res = await fetch("https://api.creatomate.com/v2/templates?limit=1", {
      headers: { Authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(10_000),
    });
    if (res.status === 401 || res.status === 403) {
      return { ok: false, message: "Chiave Creatomate non valida (401/403)." };
    }
    if (res.status === 402) {
      return { ok: false, message: "Piano Creatomate scaduto o crediti esauriti (402)." };
    }
    if (!res.ok) {
      return { ok: false, message: `Creatomate ha risposto con errore ${res.status}.` };
    }
    return { ok: true, message: "Connessione OK — API Creatomate raggiungibile." };
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      return { ok: false, message: "Creatomate: timeout di 10 secondi superato." };
    }
    return {
      ok: false,
      message: `Errore di rete verso Creatomate: ${err instanceof Error ? err.message : "sconosciuto"}.`,
    };
  }
}

// ─────────────────────────────────────────────────────────── Supabase Storage
// Test identico al percorso reale: upload di un PNG 1×1 trasparente con
// content-type image/png, come il flusso Libreria media / Generazione AI.
// Il bucket ha ALLOWED_MIME_TYPES che includono image/*; text/plain veniva
// rifiutato da policy strict (false negative).
const PNG_1x1_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
  0x89, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
  0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae,
  0x42, 0x60, 0x82,
]);

export async function testStorageAction(): Promise<DiagResult> {
  await requireOwner();
  try {
    const admin = getAdminClient();
    const { data: buckets, error: listErr } = await admin.storage.listBuckets();
    if (listErr) {
      return {
        ok: false,
        message: `Supabase Storage: ${listErr.message}. Verifica SUPABASE_SERVICE_ROLE_KEY.`,
      };
    }
    const contentMedia = (buckets ?? []).find((b) => b.name === "content-media");
    if (!contentMedia) {
      return {
        ok: false,
        message: "Bucket 'content-media' non trovato. Crealo dal dashboard Supabase Storage.",
      };
    }
    // Upload PNG 1×1 reale, come la Libreria media.
    const path = `media/_diag/${Date.now()}.png`;
    const { error: upErr } = await admin.storage.from("content-media").upload(path, PNG_1x1_BYTES, {
      contentType: "image/png",
      upsert: false,
    });
    if (upErr) {
      return {
        ok: false,
        message: `Upload PNG fallito: ${upErr.message}. Verifica policy RLS su storage.objects e ALLOWED_MIME_TYPES del bucket.`,
      };
    }
    // Firma URL (percorso Libreria lo fa sempre).
    const { error: signErr } = await admin.storage.from("content-media").createSignedUrl(path, 60);
    await admin.storage.from("content-media").remove([path]);
    if (signErr) {
      return {
        ok: false,
        message: `Upload OK ma firma URL fallita: ${signErr.message}.`,
      };
    }
    return {
      ok: true,
      message: "Bucket content-media OK (upload PNG 1×1 + firma URL + delete riusciti).",
    };
  } catch (err) {
    return {
      ok: false,
      message: `Errore Supabase Storage: ${err instanceof Error ? err.message : "sconosciuto"}.`,
    };
  }
}

// testTemplateRenderAction rimosso (Blocco AJ): pipeline satori+resvg
// disattivata (timeout 50s cronici in serverless Vercel). Vedi
// media-picker.tsx per il ragionamento sulla dismissione.

// ─────────────────────────────────────────── fal.ai — Imagen REAL submit
// Chiamata VERA (non OPTIONS/status) ai 2 ID candidati più probabili per
// Imagen 4 Ultra. COSTO: ~$0.06 per endpoint = $0.12 totali se entrambi
// girano. Ritorna il primo ID che accetta la submit e completa il job con
// un'immagine (verifica fino a 60s). Usare con parsimonia (non è un ping).
export async function testImagenRealSubmitAction(): Promise<DiagResult> {
  await requireOwner();
  const key = process.env["FAL_KEY"];
  if (!key || !key.trim()) {
    return { ok: false, message: "Chiave fal.ai non impostata (FAL_KEY)." };
  }
  const CANDIDATES = ["fal-ai/imagen4/preview/ultra", "fal-ai/imagen-4-ultra"];
  const results: string[] = [];
  let firstWorking: string | null = null;

  for (const modelId of CANDIDATES) {
    try {
      // Submit minimo: prompt "test", aspect_ratio 1:1.
      const submitRes = await fetch(`https://queue.fal.run/${modelId}`, {
        method: "POST",
        headers: {
          Authorization: `Key ${key}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ prompt: "a plain white square", aspect_ratio: "1:1" }),
        signal: AbortSignal.timeout(15_000),
      });
      const submitBody = await submitRes.text().catch(() => "");
      if (!submitRes.ok) {
        const lower = submitBody.toLowerCase();
        if (lower.includes("application") && lower.includes("not found")) {
          results.push(`✗ ${modelId}: Application not found`);
        } else {
          results.push(`✗ ${modelId}: submit ${submitRes.status} — ${submitBody.slice(0, 100)}`);
        }
        continue;
      }
      let requestId: string | null = null;
      try {
        const j = JSON.parse(submitBody) as { request_id?: string; status_url?: string };
        requestId = j.request_id ?? null;
      } catch {
        // ignore
      }
      if (!requestId) {
        results.push(`✗ ${modelId}: submit OK ma request_id mancante`);
        continue;
      }
      // Poll fino a completamento (max 60s, 5s intervals).
      const start = Date.now();
      let done = false;
      let imageFound = false;
      let lastStatus = "unknown";
      while (Date.now() - start < 40_000) {
        await new Promise((r) => setTimeout(r, 5_000));
        const statusRes = await fetch(
          `https://queue.fal.run/${modelId}/requests/${requestId}/status`,
          {
            headers: { Authorization: `Key ${key}` },
            signal: AbortSignal.timeout(10_000),
          },
        );
        if (!statusRes.ok) {
          lastStatus = `status ${statusRes.status}`;
          continue;
        }
        const statusBody = await statusRes.json().catch(() => null);
        const st = String(
          (statusBody as { status?: string })?.status ?? "",
        ).toUpperCase();
        lastStatus = st;
        if (st === "COMPLETED" || st === "OK") {
          const resultRes = await fetch(
            `https://queue.fal.run/${modelId}/requests/${requestId}`,
            {
              headers: { Authorization: `Key ${key}` },
              signal: AbortSignal.timeout(10_000),
            },
          );
          const resultBody = await resultRes.json().catch(() => null);
          const images =
            (resultBody as { images?: unknown[]; data?: { images?: unknown[] } })
              ?.images ??
            (resultBody as { data?: { images?: unknown[] } })?.data?.images;
          imageFound = Array.isArray(images) && images.length > 0;
          done = true;
          break;
        }
        if (st === "FAILED" || st === "ERROR") {
          done = true;
          break;
        }
      }
      if (done && imageFound) {
        results.push(`✓ ${modelId}: submit + result OK (immagine generata, $0.06 addebitato)`);
        if (!firstWorking) firstWorking = modelId;
      } else if (done) {
        results.push(`✗ ${modelId}: status finale ${lastStatus}, nessuna immagine`);
      } else {
        results.push(`~ ${modelId}: timeout 40s (status ${lastStatus}) — potrebbe comunque funzionare, ritesta`);
      }
    } catch (err) {
      results.push(
        `✗ ${modelId}: ${err instanceof Error ? err.message.slice(0, 60) : "errore"}`,
      );
    }
  }

  const header = firstWorking
    ? `✓ ENDPOINT FUNZIONANTE: ${firstWorking}\n\nAggiorna fal-config.ts → FAL_FINISH_MODEL_BY_KEY.photo con questo valore e riabilita l'opzione "Foto realistica".\n\n`
    : "✗ Nessuno dei 2 endpoint Imagen candidati ha prodotto un'immagine.\nRimuovi l'opzione dall'UI oppure prova un ID diverso dalla pagina fal.ai/models.\n\n";
  return {
    ok: !!firstWorking,
    message: header + results.join("\n"),
  };
}

// ─────────────────────────────────────────── fal.ai — ricerca endpoint Imagen
// Testa in sequenza una lista di endpoint ID candidati per Imagen 4 Ultra:
// fal.ai periodicamente rinomina i modelli Google (es. /preview/ultra → /ultra).
// Ritorna il primo ID che risponde 404 (= auth OK, model path valido).
// Zero costo (GET status dummy requestId).
export async function testImagenEndpointsAction(): Promise<DiagResult> {
  await requireOwner();
  const key = process.env["FAL_KEY"];
  if (!key || !key.trim()) {
    return { ok: false, message: "Chiave fal.ai non impostata (FAL_KEY)." };
  }
  // Ordine di preferenza: dall'ID originale al più nuovo possibile.
  const CANDIDATES = [
    "fal-ai/imagen4/preview/ultra",
    "fal-ai/imagen4/ultra",
    "fal-ai/imagen-4-ultra",
    "fal-ai/imagen-4/ultra",
    "fal-ai/imagen4",
    "fal-ai/imagen-4",
    "fal-ai/imagen4/preview",
    "fal-ai/imagen-4/preview",
  ];
  const dummyId = "00000000-0000-0000-0000-000000000000";
  const results: string[] = [];
  let firstWorking: string | null = null;
  for (const modelId of CANDIDATES) {
    try {
      const res = await fetch(
        `https://queue.fal.run/${modelId}/requests/${dummyId}/status`,
        {
          method: "GET",
          headers: { Authorization: `Key ${key}` },
          signal: AbortSignal.timeout(8_000),
        },
      );
      const bodyText = await res.text().catch(() => "");
      const lower = bodyText.toLowerCase();
      if (lower.includes("application") && lower.includes("not found")) {
        results.push(`✗ ${modelId}`);
      } else if (res.status === 404) {
        results.push(`✓ ${modelId} (funzionante!)`);
        if (!firstWorking) firstWorking = modelId;
      } else if (res.status === 401 || res.status === 403) {
        results.push(`✗ ${modelId}: auth negata ${res.status}`);
      } else {
        results.push(`~ ${modelId}: status ${res.status}`);
      }
    } catch (err) {
      results.push(
        `✗ ${modelId}: ${err instanceof Error ? err.message.slice(0, 50) : "errore"}`,
      );
    }
  }
  const header = firstWorking
    ? `✓ Endpoint Imagen funzionante trovato: ${firstWorking}\nAggiorna fal-config.ts FAL_FINISH_MODEL_BY_KEY.photo con questo valore.\n\n`
    : "✗ Nessun endpoint Imagen funzionante tra i candidati testati.\nControlla la pagina del modello su fal.ai/models per il nuovo ID.\n\n";
  return {
    ok: !!firstWorking,
    message: header + results.join("\n"),
  };
}

// ─────────────────────────────────────────── fal.ai — modelli premium FASE 2
// Verifica che gli endpoint ID dei tre modelli premium siano VALIDI (cioe'
// che l'app fal.ai li esponga / l'account abbia accesso). Usa lo stesso
// trucco del test fal generale: GET status di dummy ID → 404 = model path
// corretto + auth OK; 400/404 con "Application not found" nel body = ID
// non valido su fal. Zero costo.
export async function testPremiumImageModelsAction(): Promise<DiagResult> {
  await requireOwner();
  const key = process.env["FAL_KEY"];
  if (!key || !key.trim()) {
    return { ok: false, message: "Chiave fal.ai non impostata (FAL_KEY)." };
  }
  const { FAL_FINISH_MODEL_BY_KEY, FAL_FINISH_LABEL_BY_KEY } = await import(
    "@/lib/ai/fal-config"
  );
  const dummyId = "00000000-0000-0000-0000-000000000000";
  const results: string[] = [];
  let anyError = false;
  for (const [finishKey, modelId] of Object.entries(FAL_FINISH_MODEL_BY_KEY) as Array<
    [keyof typeof FAL_FINISH_MODEL_BY_KEY, string]
  >) {
    try {
      const res = await fetch(
        `https://queue.fal.run/${modelId}/requests/${dummyId}/status`,
        {
          method: "GET",
          headers: { Authorization: `Key ${key}` },
          signal: AbortSignal.timeout(10_000),
        },
      );
      const bodyText = await res.text().catch(() => "");
      const lower = bodyText.toLowerCase();
      // 404 generico (request_id dummy non trovato ma model path valido) = OK.
      // "Application not found" / 400 con messaggio specifico = ID sbagliato.
      if (lower.includes("application") && lower.includes("not found")) {
        results.push(
          `✗ ${FAL_FINISH_LABEL_BY_KEY[finishKey]}: endpoint "${modelId}" non esiste su fal.ai`,
        );
        anyError = true;
      } else if (res.status === 404) {
        results.push(`✓ ${FAL_FINISH_LABEL_BY_KEY[finishKey]} (${modelId})`);
      } else if (res.status === 401 || res.status === 403) {
        results.push(
          `✗ ${FAL_FINISH_LABEL_BY_KEY[finishKey]}: auth negata (${res.status})`,
        );
        anyError = true;
      } else if (res.status >= 500) {
        results.push(
          `~ ${FAL_FINISH_LABEL_BY_KEY[finishKey]}: fal server error ${res.status} (probabilmente transitorio)`,
        );
      } else {
        results.push(
          `~ ${FAL_FINISH_LABEL_BY_KEY[finishKey]}: status ${res.status} inatteso`,
        );
      }
    } catch (err) {
      results.push(
        `✗ ${FAL_FINISH_LABEL_BY_KEY[finishKey]}: errore rete ${err instanceof Error ? err.message : "sconosciuto"}`,
      );
      anyError = true;
    }
  }
  return {
    ok: !anyError,
    message: results.join("\n"),
  };
}
