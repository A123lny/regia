// M03 — RF-3.1 Piano editoriale AI multi-post.
// Genera N bozze in sequenza per un marchio, rispettando pesi dei pilastri e
// stagionalità (data slot). Ogni chiamata all'AI riceve il context delle bozze
// già generate nel piano corrente per evitare ripetizioni.
//
// Blocking: la server action gira per la durata dell'intero piano (~1-3 min per
// 14 bozze). In dev locale non c'e timeout; in produzione richiedera BullMQ o
// Edge Functions (nota per F0-b).

import { randomUUID } from "node:crypto";
import { getBrandKitWithLists, formatBrandContextForAI } from "@/modules/m02-brand/public";
import type { BrandPillar } from "@/modules/m02-brand/public";
import { listPartners } from "@/modules/m07-partners/public";
import { generateText } from "@/lib/ai/gemini";
import { AiTimeoutError, AiRateLimitError, AiApiError, AiMaxTokensError } from "@/lib/ai/anthropic";
import {
  logSpend,
  assertAiEnabled,
  AiKillSwitchError,
  assertBudgetOk,
  AiBudgetExceededError,
} from "@/modules/m11-admin/public";
import { insertDraft } from "./content-drafts-repo";
import { stripMarkdown } from "./generate-social-post";
import { correctWeekdays } from "./date-helpers";
import type { ContentDraft } from "./content-drafts-types";

export const PLAN_PROMPT_VERSION = "editorial-plan-v1";

export type PlanGenerationInput = {
  organizationId: string;
  brandId: string;
  brandSlug: string;
  brandDisplayName: string;
  userId: string;
  numDrafts: number; // 5..30, default 14
  startDateIso: string; // ISO local start-of-day
  excludedPillarIds: string[]; // pilastri da NON usare in questo piano
};

export type PlanGenerationResult =
  | {
      ok: true;
      planBatchId: string;
      drafts: ContentDraft[];
      totalCostUsd: number;
    }
  | {
      ok: false;
      error: string;
      partialBatchId?: string;
      partialDrafts?: ContentDraft[];
      // Costo accumulato prima dello stop (incluso l'eventuale residuo di una
      // chiamata fallita con usage noto, es. AiMaxTokensError). Il caller DEVE
      // logSpend anche su questo path: non lasciamo spesa invisibile.
      totalCostUsd?: number;
    };

/**
 * Weighted random pick di un pillar in base al suo weight.
 * Un pillar con weight=5 esce 5x piu spesso di uno con weight=1.
 */
function pickWeightedPillar(pillars: BrandPillar[]): BrandPillar {
  const totalWeight = pillars.reduce((s, p) => s + p.weight, 0);
  const target = Math.random() * totalWeight;
  let cumulative = 0;
  for (const p of pillars) {
    cumulative += p.weight;
    if (target <= cumulative) return p;
  }
  const last = pillars[pillars.length - 1];
  if (!last) throw new Error("pickWeightedPillar: array vuoto");
  return last;
}

function addDays(iso: string, n: number): Date {
  const d = new Date(iso);
  d.setDate(d.getDate() + n);
  return d;
}

function formatDateItalian(d: Date): string {
  return d.toLocaleDateString("it-IT", {
    weekday: "long",
    day: "2-digit",
    month: "long",
    year: "numeric",
  });
}

/**
 * Compone il prompt per una singola bozza del piano.
 * Puro (nessun I/O), testabile.
 */
export function composePlanItemPrompt(input: {
  brandDisplayName: string;
  brandContext: string;
  pillar: BrandPillar;
  slotDate: Date;
  previousItemsSummary: Array<{ dayIndex: number; pillar: string; theme: string }>;
  // Opzionale: lista nomi ristoranti partner attivi del brand. Serve ai pilastri
  // tipo "Ristorante della settimana" che prima venivano generati generici.
  partnerRestaurants?: string[];
  // Nomi gia' usati nel piano corrente: per rotazione deterministica, evita di
  // ripetere lo stesso ristorante prima di aver esaurito la lista.
  usedPartnerNames?: string[];
  // Recensioni REALI positive del brand (rating >= 4). Unica fonte autorizzata
  // per il pilastro "recensioni positive": zero recensioni -> il post invita
  // a lasciarne una (niente citazioni inventate).
  realReviews?: Array<{ authorName: string; textOriginal: string; rating: number }>;
}): { systemPrompt: string; userMessage: string } {
  const dayLabel = formatDateItalian(input.slotDate);

  // Se il pillar ha a che fare con un partner (parole chiave tipiche) e abbiamo
  // la lista, forziamo la scelta di un nome specifico non ancora usato.
  const pillarName = input.pillar.name.toLowerCase();
  const isRestaurantPillar =
    /ristorante|partner|locale|cucina|chef/.test(pillarName) &&
    (input.partnerRestaurants?.length ?? 0) > 0;
  const isReviewPillar = /recensio|testimoni|feedback.*client/.test(pillarName);

  // Sezione recensioni:
  //   - pillar NON di recensioni: non parliamo di recensioni.
  //   - pillar recensioni + recensioni reali: inietta SOLO quelle, vieta
  //     altri nomi/citazioni.
  //   - pillar recensioni + zero recensioni reali: cambia strategia ->
  //     il post INVITA i clienti a lasciare una recensione.
  const reviewsSection = (() => {
    if (!isReviewPillar) return "";
    const realReviews = input.realReviews ?? [];
    if (realReviews.length === 0) {
      return (
        `\n<pillar-recensioni-senza-dati>\n` +
        `IMPORTANTE: questo marchio non ha ancora recensioni positive salvate in piattaforma. ` +
        `NON inventare recensioni, citazioni fra virgolette o nomi di clienti (es. "Marco R.", "[Nome Cliente]"). ` +
        `Invece, scrivi un post che INVITA i clienti a lasciare una recensione (Google, social) senza citare recensioni finte. ` +
        `Esempio di tono: "Ti sei trovato bene? Una recensione su Google ci aiuta a crescere — basta un minuto."\n` +
        `</pillar-recensioni-senza-dati>`
      );
    }
    const list = realReviews
      .slice(0, 8)
      .map(
        (r, i) =>
          `${i + 1}. ${r.authorName} (${r.rating}★): "${r.textOriginal.replace(/\s+/g, " ").slice(0, 200)}"`,
      )
      .join("\n");
    return (
      `\n<recensioni-reali-autorizzate>\n` +
      `Queste sono le UNICHE recensioni che puoi citare per questo post. Non usare nomi o testi diversi. ` +
      `Se citi una recensione, usa esattamente nome e testo di una di queste:\n${list}\n` +
      `</recensioni-reali-autorizzate>`
    );
  })();

  const partnerSection = (() => {
    if (!isRestaurantPillar) return "";
    const used = new Set(input.usedPartnerNames ?? []);
    const available = (input.partnerRestaurants ?? []).filter((n) => !used.has(n));
    const list = available.length > 0 ? available : (input.partnerRestaurants ?? []);
    const pick = list[0] ?? null;
    if (!pick) return "";
    return (
      `\n<partner-selezionato>\n` +
      `Per questo post usa il ristorante "${pick}". ` +
      `Scrivi il post nominandolo esplicitamente nel testo (il nome deve apparire). ` +
      `Non inventare piatti, prezzi o orari: se non li hai, resta sul generale.\n` +
      `</partner-selezionato>`
    );
  })();

  const systemPrompt =
    `Sei l'assistente editoriale del marchio "${input.brandDisplayName}".\n` +
    `Genera UN post social per il giorno indicato, coerente col brand kit e con il pilastro richiesto.\n\n` +
    `<brand-kit>\n${input.brandContext}\n</brand-kit>` +
    partnerSection +
    reviewsSection +
    `\n\nREGOLE:\n` +
    `- Rispetta rigorosamente il tono di voce e i vincoli del brand kit.\n` +
    `- Il post appartiene al pilastro "${input.pillar.name}".\n` +
    `- Considera stagionalità e giorno della settimana.\n` +
    `- Non inventare dati concreti (prezzi, date, nomi): se mancano, tieni il post generico o lascia placeholder [DA COMPILARE].\n` +
    `- Non ripetere temi già usati nei giorni precedenti (elencati sotto).\n` +
    `- NON citare luoghi o mezzi di trasporto non presenti nel brand kit. Se il brand è una stazione di servizio carburante, non parlare mai di treni, binari, pendolari del treno, ferrovie.\n` +
    `- NON inventare recensioni, citazioni fra virgolette, testimonianze o nomi di clienti. Se vuoi parlare di recensioni, usa SOLO quelle nella sezione <recensioni-reali-autorizzate> se presente, oppure invita i clienti a lasciarne una.\n\n` +
    `FORMATO DI RISPOSTA (JSON valido, senza altro testo):\n` +
    `{"theme": "descrizione breve del tema (max 100 caratteri)", "post": "testo completo del post social"}\n`;

  const previousSection =
    input.previousItemsSummary.length === 0
      ? "<piano-in-corso>\n(nessun post generato ancora, questo e il primo)\n</piano-in-corso>"
      : "<piano-in-corso>\n" +
        input.previousItemsSummary
          .map((it) => `Giorno ${it.dayIndex + 1} — pilastro "${it.pillar}" — tema: ${it.theme}`)
          .join("\n") +
        "\n</piano-in-corso>";

  const userMessage =
    `Genera il post per:\n` +
    `<slot>\nData: ${dayLabel}\nPilastro: ${input.pillar.name}\n</slot>\n\n` +
    previousSection;

  return { systemPrompt, userMessage };
}

/**
 * Parse robusto della risposta JSON dell'AI.
 * Fallback: se il parsing fallisce, tratta l'intera risposta come "post" con theme = pillar name.
 */
function parsePlanItemResponse(
  text: string,
  fallbackPillarName: string,
): { theme: string; post: string } {
  // Rimuovi eventuali code fence markdown
  const cleaned = text
    .trim()
    .replace(/^```(?:json)?\s*/, "")
    .replace(/\s*```$/, "")
    .trim();

  function fromObj(obj: unknown): { theme: string; post: string } | null {
    if (!obj || typeof obj !== "object") return null;
    const o = obj as { theme?: unknown; post?: unknown };
    if (typeof o.post === "string" && o.post.length > 0) {
      return {
        theme:
          typeof o.theme === "string" && o.theme.length > 0
            ? o.theme.slice(0, 100)
            : fallbackPillarName,
        post: o.post,
      };
    }
    return null;
  }

  // Tentativo 1: JSON object diretto
  try {
    const parsed = JSON.parse(cleaned);
    // Caso array (es. [{ "theme": ..., "post": ... }]) - prendi il primo
    if (Array.isArray(parsed)) {
      for (const item of parsed) {
        const r = fromObj(item);
        if (r) return r;
      }
    } else {
      const r = fromObj(parsed);
      if (r) return r;
    }
  } catch {
    // continua coi fallback
  }

  // Tentativo 2: se il testo contiene un JSON object/array, estrailo con regex
  // (a volte il modello mette testo prima o dopo).
  const jsonMatch = cleaned.match(/(\{[\s\S]*\}|\[[\s\S]*\])/);
  if (jsonMatch) {
    try {
      const parsed = JSON.parse(jsonMatch[0]);
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          const r = fromObj(item);
          if (r) return r;
        }
      } else {
        const r = fromObj(parsed);
        if (r) return r;
      }
    } catch {
      // continua
    }
  }

  // Tentativo 3: se inizia con { o [ ma non e' parsabile, e' JSON rotto:
  // NON salvarlo come testo del post. Usa fallback con pillar name e un
  // testo vuoto (il draft verra' marcato come "da rigenerare").
  if (cleaned.startsWith("{") || cleaned.startsWith("[")) {
    return {
      theme: fallbackPillarName,
      post: "(Generazione fallita: risposta AI malformata. Rigenera questa bozza.)",
    };
  }

  // Tentativo 4: testo piano (il modello ha ignorato il formato JSON).
  return { theme: fallbackPillarName, post: cleaned };
}

export async function runGenerateEditorialPlan(
  input: PlanGenerationInput,
): Promise<PlanGenerationResult> {
  // 1. Brand kit obbligatorio
  const bundle = await getBrandKitWithLists(input.brandId);
  if (!bundle) {
    return {
      ok: false,
      error: `Brand kit non configurato. Completa /marchi/${input.brandSlug} prima di generare un piano.`,
    };
  }

  // 2. Filtra pilastri: escludi quelli richiesti, tieni solo quelli con weight >= 1
  const usablePillars = bundle.pillars.filter(
    (p) => !input.excludedPillarIds.includes(p.id) && p.weight >= 1,
  );
  if (usablePillars.length === 0) {
    return {
      ok: false,
      error:
        "Nessun pilastro disponibile per il piano. Configura almeno un pilastro nel brand kit e non escluderlo tutto.",
    };
  }

  // 3. Brand context (Markdown, fidato)
  const brandContext = await formatBrandContextForAI(input.brandId);

  // 3b. Elenco partner ristoranti attivi del brand (se il brand e' Lenny-like).
  // Serve ai pilastri tipo "Ristorante della settimana" che altrimenti
  // restano generici. Errore qui non blocca il piano: continua senza lista.
  let partnerNames: string[] = [];
  try {
    const partners = await listPartners({
      organizationId: input.organizationId,
      brandId: input.brandId,
      status: "attivo",
    });
    partnerNames = partners.map((p) => p.name).filter((n) => n.trim().length > 0);
  } catch (err) {
    console.warn("[plan-generator] listPartners non disponibile:", (err as Error).message);
  }

  // 3c. Recensioni reali del brand con rating >= 4 (approved o published).
  // Se un pilastro del piano e' "recensioni positive", passiamo QUESTE al
  // modello come unica fonte autorizzata. Se sono zero, il tema del post
  // diventa "invita a lasciare una recensione" (vedi applyRealReviews).
  let realReviews: Array<{ authorName: string; textOriginal: string; rating: number }> = [];
  try {
    const { listReviews } = await import("@/modules/m08-reviews/public");
    const rows = await listReviews(input.organizationId, {
      brandIds: [input.brandId],
      statuses: ["approved", "published_externally", "draft_ready"],
    });
    realReviews = rows
      .filter((r) => r.rating >= 4 && r.textOriginal && r.textOriginal.trim().length > 0)
      .map((r) => ({
        authorName: (r.authorName ?? "Anonimo").trim(),
        textOriginal: r.textOriginal!.trim(),
        rating: r.rating,
      }));
  } catch (err) {
    console.warn("[plan-generator] listReviews non disponibile:", (err as Error).message);
  }

  // 4. Loop sequenziale: N chiamate AI con context accumulato
  const planBatchId = randomUUID();
  const drafts: ContentDraft[] = [];
  const summary: Array<{ dayIndex: number; pillar: string; theme: string }> = [];
  const usedPartnerNames: string[] = [];
  let totalCostUsd = 0;

  // Helper interno: logga la spesa di una singola chiamata AI. Non-blocking
  // ma loggato se fallisce: non vogliamo che un errore su ai_spend_ledger
  // rompa il piano, ma non vogliamo nemmeno perderlo.
  const logDraftSpend = async (
    cost: number,
    tokensIn: number,
    tokensOut: number,
    targetDraftId: string | null,
    action: string,
  ) => {
    try {
      const spendInput: Parameters<typeof logSpend>[0] = {
        organizationId: input.organizationId,
        brandId: input.brandId,
        category: "gemini",
        action,
        costUsd: cost,
        tokensIn,
        tokensOut,
      };
      if (targetDraftId) {
        spendInput.targetType = "draft";
        spendInput.targetId = targetDraftId;
      }
      await logSpend(spendInput);
    } catch (err) {
      console.warn("[plan-generator] logSpend fallito:", (err as Error).message);
    }
  };

  // Throttle inter-chiamata: Gemini free tier e' ~10 RPM. Distanziando le
  // chiamate di 7 secondi rientriamo largamente sotto il limite senza che
  // il retry di gemini.ts debba scattare. Costa un piano di 14 bozze ~100s
  // invece dei 30-40s di prima, ma il piano non si ferma piu' a meta'.
  const INTER_CALL_DELAY_MS = 7_000;

  for (let i = 0; i < input.numDrafts; i++) {
    if (i > 0) {
      await new Promise((r) => setTimeout(r, INTER_CALL_DELAY_MS));
    }

    // Re-check kill switch e budget prima di ogni draft: se l'owner spegne
    // l'AI o esaurisce il budget a meta' piano, ci fermiamo subito invece di
    // continuare a bruciare chiamate. Fail-closed su errore del check.
    try {
      await assertAiEnabled(input.organizationId);
      await assertBudgetOk(input.organizationId, "gemini");
    } catch (err) {
      const madeCount = drafts.length;
      const reason =
        err instanceof AiKillSwitchError
          ? "Interruttore AI attivato dall'owner"
          : err instanceof AiBudgetExceededError
            ? "Budget AI esaurito"
            : "Controllo AI fallito";
      return {
        ok: false,
        error: `Piano interrotto al draft ${i + 1}/${input.numDrafts}: ${reason}. ${madeCount} bozze gia' create restano in stato draft.`,
        partialBatchId: planBatchId,
        partialDrafts: drafts,
        totalCostUsd,
      };
    }

    const pillar = pickWeightedPillar(usablePillars);
    const slotDate = addDays(input.startDateIso, i);

    const { systemPrompt, userMessage } = composePlanItemPrompt({
      brandDisplayName: input.brandDisplayName,
      brandContext,
      pillar,
      slotDate,
      previousItemsSummary: summary,
      partnerRestaurants: partnerNames,
      usedPartnerNames,
      realReviews,
    });

    let result;
    try {
      // Budget generoso: una bozza puo' arrivare a ~300 parole di post +
      // overhead JSON. 2048 token lasciano margine, anche considerando che
      // gemini.ts gia' disabilita il thinking budget.
      result = await generateText({
        systemPrompt,
        userMessage,
        maxTokens: 2048,
        responseMimeType: "application/json",
      });
    } catch (err) {
      // Errori AI: interrompe il piano ma non perde i draft gia creati.
      // Se e' rate limit o timeout, lascia esplicitamente un suggerimento di
      // riprovare: il retry di gemini.ts ha gia' fatto 3 tentativi e fallito
      // -> servono qualche minuto di attesa (quota Gemini free-tier ~10 RPM).
      let errMsg = "Errore imprevisto";
      let suggestion = "";
      if (err instanceof AiMaxTokensError) {
        // Chiamata effettuata e billed: logga la spesa anche se non c'e' draft.
        totalCostUsd += err.costUsd;
        await logDraftSpend(
          err.costUsd,
          err.tokensIn,
          err.tokensOut,
          null,
          "editorial.plan_item_truncated",
        );
        errMsg = "Risposta AI troncata";
        suggestion = " Riprova con meno bozze o tema piu' corto.";
      } else if (err instanceof AiTimeoutError) {
        errMsg = "Timeout servizio AI";
        suggestion = " Riprova tra qualche minuto.";
      } else if (err instanceof AiRateLimitError) {
        errMsg = "Rate limit AI raggiunto (quota Gemini free-tier)";
        suggestion =
          " Attendi 1-2 minuti e genera un nuovo piano con i restanti giorni, oppure passa a un piano a pagamento.";
      } else if (err instanceof AiApiError) {
        errMsg = `AI error ${err.status}`;
        if (err.status === 503) suggestion = " Servizio AI sovraccarico, riprova tra 1-2 minuti.";
      } else if (err instanceof Error) {
        errMsg = err.message;
      }
      const madeCount = drafts.length;
      return {
        ok: false,
        error: `Piano interrotto al draft ${i + 1}/${input.numDrafts}: ${errMsg}.${suggestion} ${madeCount} bozze gia' create restano in stato draft (le vedi in /contenuti/${input.brandSlug}).`,
        partialBatchId: planBatchId,
        partialDrafts: drafts,
        totalCostUsd,
      };
    }

    // ORDINE CRITICO: la chiamata AI e' gia' billed da Gemini. Loggiamo la
    // spesa SUBITO, PRIMA di parsing/insert. Se poi il parsing o
    // insertDraft falliscono, la spesa resta comunque riflessa nel ledger
    // (fixa spend-ledger-bypass-ordering: senza questo, un crash su insert
    // nascondeva il costo).
    totalCostUsd += result.costUsd;
    await logDraftSpend(
      result.costUsd,
      result.tokensIn,
      result.tokensOut,
      null, // targetId draft non ancora disponibile, lo colleghiamo via batch
      "editorial.plan_item",
    );

    let parsed = parsePlanItemResponse(result.text, pillar.name);

    // Post-check: rigenerazione UNA volta se il testo contiene:
    //  (a) "treno|binari|ferrovi|pendolari del treno" (il brand e' stazione di
    //      servizio, non ferroviaria)
    //  (b) virgolette di recensione « » o " " con nome "Nome L." non presente
    //      nelle recensioni reali
    const forbiddenRail = /\b(treno|treni|binari|binario|ferrovi\w*|pendolari del treno)\b/i;
    const quotedReviewLike = /[«"»]([^«»"\n]{20,300})[«"»]/;
    const madeUpName = /\b[A-Z][a-zà-ù]{2,15}\s+[A-Z]\./;
    const realNames = new Set(
      realReviews.map((r) => r.authorName.toLowerCase().trim()),
    );
    const needsRegen = (text: string): string | null => {
      if (forbiddenRail.test(text)) return "treno_binari_ferrovia";
      if (quotedReviewLike.test(text) && madeUpName.test(text)) {
        const nameMatch = text.match(madeUpName);
        if (nameMatch && !realNames.has(nameMatch[0].toLowerCase().trim())) {
          return "recensione_inventata";
        }
      }
      return null;
    };
    const regenReason = needsRegen(parsed.post);
    if (regenReason) {
      console.warn("[plan-generator] regen guard", {
        regenReason,
        pillar: pillar.name,
        preview: parsed.post.slice(0, 120),
      });
      try {
        const retry = await generateText({
          systemPrompt:
            systemPrompt +
            `\n\nATTENZIONE: la generazione precedente conteneva un contenuto vietato (${regenReason}). ` +
            `NON usare treni/binari/ferrovie, e NON inventare recensioni/citazioni. Riscrivi il post rispettando queste regole.`,
          userMessage,
          maxTokens: 2048,
          responseMimeType: "application/json",
        });
        totalCostUsd += retry.costUsd;
        await logDraftSpend(
          retry.costUsd,
          retry.tokensIn,
          retry.tokensOut,
          null,
          "editorial.plan_item_regen",
        );
        const retryParsed = parsePlanItemResponse(retry.text, pillar.name);
        // Se anche il retry e' sporco, usa fallback sicuro (no post sbagliato).
        if (needsRegen(retryParsed.post)) {
          parsed = {
            theme: pillar.name,
            post:
              "(Generazione di questa bozza interrotta: il modello non è riuscito a rispettare i vincoli del brand su questo tema. Rigenera manualmente o cambia pilastro.)",
          };
        } else {
          parsed = retryParsed;
        }
      } catch (err) {
        console.warn("[plan-generator] regen fallita:", (err as Error).message);
      }
    }

    const dayLabel = formatDateItalian(slotDate);
    const themeInput = `[${pillar.name}] ${parsed.theme} — ${dayLabel}`;

    let draft;
    try {
      draft = await insertDraft({
        organizationId: input.organizationId,
        brandId: input.brandId,
        channel: "social",
        themeInput,
        generatedText: correctWeekdays(stripMarkdown(parsed.post)),
        promptVersion: PLAN_PROMPT_VERSION,
        modelUsed: result.model,
        tokensIn: result.tokensIn,
        tokensOut: result.tokensOut,
        costUsd: result.costUsd,
        latencyMs: result.latencyMs,
        createdBy: input.userId,
        planBatchId,
      });
    } catch (err) {
      // Log server-side del dettaglio tecnico (planBatchId + err.message)
      // per debug. Al caller/audit mandiamo solo un messaggio generico: evita
      // leak di struttura DB, constraint names, errori Postgres grezzi.
      console.error("[plan-generator] insertDraft fallito", {
        planBatchId,
        draftIndex: i,
        err: err instanceof Error ? err.message : String(err),
      });
      const madeCount = drafts.length;
      return {
        ok: false,
        error: `Piano interrotto al draft ${i + 1}/${input.numDrafts}: errore salvataggio bozza. ${madeCount} bozze gia' create restano in stato draft.`,
        partialBatchId: planBatchId,
        partialDrafts: drafts,
        totalCostUsd,
      };
    }

    drafts.push(draft);
    summary.push({ dayIndex: i, pillar: pillar.name, theme: parsed.theme });

    // Se il post nomina esplicitamente uno dei partner, marchiamolo come usato
    // cosi' la prossima iterazione del pillar "ristorante" sceglie un altro.
    for (const partnerName of partnerNames) {
      if (parsed.post.toLowerCase().includes(partnerName.toLowerCase())) {
        if (!usedPartnerNames.includes(partnerName)) usedPartnerNames.push(partnerName);
      }
    }
  }

  return { ok: true, planBatchId, drafts, totalCostUsd };
}
