"use server";

// Estrae titolo + sottotitolo + CTA da una bozza usando Gemini.
// Produce JSON con 3 campi:
//  - title: max 6 parole, zero punteggiatura finale, no markdown
//  - subtitle: UNA frase completa italiana, max 120 char, no troncamenti
//  - cta: max 4 parole, imperativa ("Scopri", "Prenota", "Vieni")
//
// Il parsing e' tollerante a code fence ```json``` e a chiavi in italiano.
// Costo: ~$0.0001 per chiamata.

import { getSessionOrRedirect } from "@/lib/auth/session";
import { requireCapability } from "@/lib/auth/permissions";
import { getContentDraft } from "@/modules/m03-editorial/public";
import { assertBudgetOk, AiBudgetExceededError, logSpend } from "@/modules/m11-admin/public";
import { generateText } from "@/lib/ai/gemini";

export type ExtractTitlesResult =
  { ok: true; title: string; subtitle: string; cta: string } | { ok: false; error: string };

/** Rimuove eventuali markdown fence o preamboli dal testo e isola il primo
 * oggetto JSON ben formato. Gemini con responseMimeType application/json
 * di solito ritorna JSON pulito ma non e' garantito al 100%. */
function extractJsonObject(raw: string): string | null {
  const trimmed = raw.trim();
  // Rimuove fence ```json ... ```
  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fenceMatch && fenceMatch[1]) return fenceMatch[1].trim();
  // Isola il primo blocco { ... }
  const braceStart = trimmed.indexOf("{");
  const braceEnd = trimmed.lastIndexOf("}");
  if (braceStart !== -1 && braceEnd > braceStart) {
    return trimmed.slice(braceStart, braceEnd + 1);
  }
  return null;
}

function pickString(obj: Record<string, unknown>, keys: string[]): string {
  for (const k of keys) {
    const v = obj[k];
    if (typeof v === "string" && v.trim().length > 0) return v.trim();
  }
  return "";
}

export async function extractVisualTitlesAction(input: {
  draftId: string;
}): Promise<ExtractTitlesResult> {
  const session = await getSessionOrRedirect();
  try {
    requireCapability(session, "content.generate");
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Non autorizzato." };
  }

  const draft = await getContentDraft(input.draftId, session.organizationId);
  if (!draft) return { ok: false, error: "Bozza non trovata." };

  const text = (draft.generatedText || draft.themeInput || "").replace(/\s+/g, " ").trim();
  if (text.length < 10) {
    return { ok: false, error: "Testo bozza troppo corto." };
  }

  // Fail-closed budget gate.
  try {
    await assertBudgetOk(session.organizationId, "gemini", 0.0005);
  } catch (err) {
    if (err instanceof AiBudgetExceededError) return { ok: false, error: err.message };
    return {
      ok: false,
      error: `Verifica budget fallita: ${err instanceof Error ? err.message : "errore"}`,
    };
  }

  // Rileva se la bozza riguarda un brand "stazione servizio/officina" per
  // iniettare il divieto di treni/ferrovie.
  const lower = (draft.themeInput + " " + text).toLowerCase();
  const isFuelStation = /eni|carburant|stazione.*servizio|benzin|pompa|gasolio/.test(lower);
  const isMechanic = /officina|meccanic|gommist|tagliando|revision|freni/.test(lower);
  const brandHint =
    isFuelStation
      ? "\n- VIETATO: parole treno, treni, binari, ferrovia, pendolari del treno. " +
        "'Stazione' in questo contesto significa stazione di servizio carburante, mai ferroviaria."
      : isMechanic
        ? "\n- CONTESTO: questo e' un'officina meccanica. Non menu, non ristorazione, non delivery."
        : "";

  let result;
  try {
    result = await generateText({
      systemPrompt:
        "Dato un testo marketing italiano, rispondi SOLO con JSON valido con tre chiavi:\n" +
        '  { "title": "...", "subtitle": "...", "cta": "..." }\n\n' +
        "Regole:\n" +
        "- title: MAX 6 parole, titolo d'effetto in italiano corretto. USA gli\n" +
        "  apostrofi italiani (l'inverno, l'auto, l'estate, dell'officina). Niente\n" +
        "  puntini di sospensione, niente punteggiatura finale, niente asterischi\n" +
        "  o markdown.\n" +
        "- subtitle: UNA frase completa italiana, MAX 120 caratteri. USA gli\n" +
        '  apostrofi italiani. Niente troncamenti, niente "...", niente ellissi.\n' +
        "- cta: max 4 parole, imperativa italiana corretta (\"Scopri\", \"Prenota\",\n" +
        "  \"Vieni a\", \"Ordina ora\"). No punteggiatura, no markdown. Se il testo\n" +
        '  è un avviso neutro, usa "Scopri di più".\n' +
        '- PREZZI E NUMERI: sempre in CIFRE, mai in lettere. Scrivi "15 €",\n' +
        '  "20%", "3", non "quindici euro", "venti per cento", "tre".\n' +
        "- Non inventare dati (nomi, orari, prezzi, luoghi) che non sono nel testo." +
        brandHint +
        "\n- NIENTE preambolo, NIENTE code fence, NIENTE testo extra: solo il JSON.",
      userMessage: `<testo>\n${text.slice(0, 1500)}\n</testo>`,
      maxTokens: 500,
      responseMimeType: "application/json",
    });
  } catch (err) {
    return {
      ok: false,
      error: `Estrazione titoli fallita: ${err instanceof Error ? err.message : "errore"}`,
    };
  }

  // Log spend (best-effort).
  try {
    await logSpend({
      organizationId: session.organizationId,
      brandId: draft.brandId,
      category: "gemini",
      action: "creatomate.title_extract",
      costUsd: result.costUsd,
      tokensIn: result.tokensIn,
      tokensOut: result.tokensOut,
      targetType: "draft",
      targetId: draft.id,
    });
  } catch {
    // best-effort
  }

  // Parsing difensivo: fence, preamboli, chiavi in italiano.
  const isolated = extractJsonObject(result.text) ?? result.text;
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(isolated) as Record<string, unknown>;
  } catch (err) {
    console.warn("[title-extract] JSON parse failed", {
      rawPreview: result.text.slice(0, 200),
      err: err instanceof Error ? err.message : String(err),
    });
    return {
      ok: false,
      error:
        "Gemini ha risposto in un formato non JSON. Riprova (free tier Gemini può rispondere diversamente a bassa temperatura).",
    };
  }

  const titleRaw = pickString(parsed, ["title", "titolo"]);
  const subtitleRaw = pickString(parsed, ["subtitle", "sottotitolo", "subheading"]);
  const ctaRaw = pickString(parsed, ["cta", "call_to_action", "callToAction", "button"]);
  if (!titleRaw || !subtitleRaw) {
    console.warn("[title-extract] campi incompleti", {
      hasTitle: !!titleRaw,
      hasSubtitle: !!subtitleRaw,
      hasCta: !!ctaRaw,
      rawPreview: result.text.slice(0, 200),
    });
    return {
      ok: false,
      error:
        "La risposta Gemini non ha prodotto titolo e sottotitolo. Riformula il testo della bozza e riprova.",
    };
  }

  // Post-check: reinserisci apostrofi italiani dove il modello li ha omessi.
  // Pattern comune: "l inverno" -> "l'inverno", "dell auto" -> "dell'auto".
  function fixApostrophes(s: string): string {
    return s
      // l / un / dell / nell / sull / all + spazio + vocale -> con apostrofo
      .replace(/\b(l|un|dell|nell|sull|all|dall|quell|tutt)\s+([aeiouAEIOUàèéìòóù])/g, "$1'$2")
      // Normalizza apostrofi typografici in apostrofi semplici per i render.
      .replace(/[‘’ʼʻ]/g, "'");
  }

  // Clamp finale: asterischi/markdown rimossi, max N parole. Apostrofi
  // PRESERVATI (il regex precedente non li tocca).
  const cleanTitle = fixApostrophes(titleRaw)
    .replace(/[*_`"]/g, "")
    .replace(/[.!?,;:]+$/, "")
    .split(/\s+/)
    .slice(0, 6)
    .join(" ");
  const cleanSubtitle = fixApostrophes(subtitleRaw).replace(/[*_`]/g, "").slice(0, 120);
  const cleanCta = fixApostrophes(ctaRaw || "Scopri di più")
    .replace(/[*_`"]/g, "")
    .replace(/[.!?,;:]+$/, "")
    .split(/\s+/)
    .slice(0, 4)
    .join(" ");
  return { ok: true, title: cleanTitle, subtitle: cleanSubtitle, cta: cleanCta };
}
