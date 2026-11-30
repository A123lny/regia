"use server";

// Estrae titolo breve + sottotitolo da una bozza usando Gemini.
// Il flusso "Crea visual" / "Da template" aveva come titolo di default
// l'inizio del testo generato troncato a 60 char ("L'inverno e' ormai
// alle porte, e con…"), che e' brutto da vedere dentro un reel/post.
// Questa action chiede a Gemini di produrre:
//  - title: max 6 parole, zero punteggiatura finale, adatto a bandiera
//  - subtitle: max 120 caratteri, frase COMPLETA (nessun troncamento)
//
// Costo: ~$0.0001 per chiamata, free tier Gemini.

import { getSessionOrRedirect } from "@/lib/auth/session";
import { requireCapability } from "@/lib/auth/permissions";
import { getContentDraft } from "@/modules/m03-editorial/public";
import { assertBudgetOk, AiBudgetExceededError, logSpend } from "@/modules/m11-admin/public";
import { generateText } from "@/lib/ai/gemini";

export type ExtractTitlesResult =
  { ok: true; title: string; subtitle: string } | { ok: false; error: string };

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

  // Budget gate (stima pessimistica $0.0005). Fail-CLOSED: qualunque errore
  // (budget superato, kill switch, DB down) blocca la chiamata Gemini.
  // Altrimenti un errore di infra permetterebbe di aggirare il cap.
  try {
    await assertBudgetOk(session.organizationId, "gemini", 0.0005);
  } catch (err) {
    if (err instanceof AiBudgetExceededError) return { ok: false, error: err.message };
    return {
      ok: false,
      error: `Verifica budget fallita: ${err instanceof Error ? err.message : "errore"}`,
    };
  }

  let result;
  try {
    result = await generateText({
      systemPrompt:
        "Estrai da un testo marketing italiano DUE elementi in formato JSON stretto:\n" +
        '  { "title": "...", "subtitle": "..." }\n\n' +
        "Regole:\n" +
        "- title: max 6 parole, titolo d'effetto per un post/locandina. Niente puntini di sospensione.\n" +
        "  Niente punteggiatura finale. Zero asterischi o markdown.\n" +
        "- subtitle: UNA frase completa italiana, max 120 caratteri. Niente troncamenti,\n" +
        '  niente "...", niente ellissi. Non usare asterischi o markdown.\n' +
        "- Non inventare dati (nomi, orari, prezzi, luoghi) che non sono nel testo.\n" +
        "- Output SOLO il JSON, senza preambolo ne' backtick.",
      userMessage: text.slice(0, 1500),
      maxTokens: 300,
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

  let parsed: { title?: unknown; subtitle?: unknown };
  try {
    parsed = JSON.parse(result.text) as typeof parsed;
  } catch {
    return { ok: false, error: "Risposta Gemini non valida (JSON malformato)." };
  }
  const title = typeof parsed.title === "string" ? parsed.title.trim() : "";
  const subtitle = typeof parsed.subtitle === "string" ? parsed.subtitle.trim() : "";
  if (!title || !subtitle) {
    return { ok: false, error: "Risposta Gemini incompleta." };
  }
  // Clamp finale: asterischi/markdown rimossi, max 6 parole sul title.
  const cleanTitle = title
    .replace(/[*_`]/g, "")
    .replace(/\.$/, "")
    .split(/\s+/)
    .slice(0, 6)
    .join(" ");
  const cleanSubtitle = subtitle.replace(/[*_`]/g, "").slice(0, 120);
  return { ok: true, title: cleanTitle, subtitle: cleanSubtitle };
}
