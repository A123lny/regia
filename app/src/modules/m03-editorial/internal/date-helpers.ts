// Date helpers per iniezione nel prompt AI e post-check.
//
// Problema osservato in produzione:
//  - Avviso rapido "bar chiuso il 24 dicembre pomeriggio dalle 15"
//    -> AI risponde "martedì 24 dicembre" ma 24/12/2026 è giovedì.
//  - Pattern comune: il modello sbaglia la combinazione giorno-della-
//    settimana + data numerica anche quando sa l'anno.
//
// Strategia: calcolare in codice il giorno della settimana per ogni data
// citata e passarlo esplicitamente al prompt. In piu' un post-check: se
// il testo contiene "<giorno> <N> <mese>" con giorno sbagliato, corregge.
//
// Fuso Europe/Rome fissato da instrumentation.ts.

const MONTHS_IT: Record<string, number> = {
  gennaio: 0,
  febbraio: 1,
  marzo: 2,
  aprile: 3,
  maggio: 4,
  giugno: 5,
  luglio: 6,
  agosto: 7,
  settembre: 8,
  ottobre: 9,
  novembre: 10,
  dicembre: 11,
};

const WEEKDAYS_IT = [
  "domenica",
  "lunedì",
  "martedì",
  "mercoledì",
  "giovedì",
  "venerdì",
  "sabato",
];

// Varianti comuni con e senza accento + "mercoledi'" ecc.
const WEEKDAY_ALIASES: Record<string, string> = {
  domenica: "domenica",
  lunedi: "lunedì",
  "lunedi'": "lunedì",
  lunedì: "lunedì",
  martedi: "martedì",
  "martedi'": "martedì",
  martedì: "martedì",
  mercoledi: "mercoledì",
  "mercoledi'": "mercoledì",
  mercoledì: "mercoledì",
  giovedi: "giovedì",
  "giovedi'": "giovedì",
  giovedì: "giovedì",
  venerdi: "venerdì",
  "venerdi'": "venerdì",
  venerdì: "venerdì",
  sabato: "sabato",
};

/** Ritorna il giorno della settimana ("giovedì") per una data (anno corrente default). */
export function weekdayFor(day: number, monthName: string, year?: number): string | null {
  const m = MONTHS_IT[monthName.toLowerCase()];
  if (m === undefined) return null;
  const y = year ?? new Date().getFullYear();
  const d = new Date(y, m, day);
  if (d.getMonth() !== m || d.getDate() !== day) return null; // data invalida
  return WEEKDAYS_IT[d.getDay()] ?? null;
}

/** Estrae dalle date "<N> <mese>" dal testo utente e ritorna mapping giorno->weekday. */
export function extractDateHints(text: string, year?: number): Array<{ date: string; weekday: string }> {
  const re = /\b(\d{1,2})\s+(gennaio|febbraio|marzo|aprile|maggio|giugno|luglio|agosto|settembre|ottobre|novembre|dicembre)\b/gi;
  const hints: Array<{ date: string; weekday: string }> = [];
  const seen = new Set<string>();
  let m;
  while ((m = re.exec(text)) !== null) {
    const day = parseInt(m[1]!, 10);
    const month = m[2]!.toLowerCase();
    const key = `${day}-${month}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const wd = weekdayFor(day, month, year);
    if (wd) hints.push({ date: `${day} ${month}`, weekday: wd });
  }
  return hints;
}

/** Costruisce il blocco testuale da mettere nel system prompt. */
export function dateHintsBlock(text: string, year?: number): string {
  const hints = extractDateHints(text, year);
  if (hints.length === 0) return "";
  const lines = hints.map((h) => `- ${h.date} è ${h.weekday}`);
  return (
    "GIORNI DELLA SETTIMANA PER LE DATE CITATE (calcolati in codice, usa questi, non calcolarli a mente):\n" +
    lines.join("\n")
  );
}

/** Post-check: se il testo contiene "<weekday> <N> <mese>" con weekday sbagliato, corregge. */
export function correctWeekdays(text: string, year?: number): string {
  const re = /\b(domenica|luned[iì]'?|marted[iì]'?|mercoled[iì]'?|gioved[iì]'?|venerd[iì]'?|sabato)\s+(\d{1,2})\s+(gennaio|febbraio|marzo|aprile|maggio|giugno|luglio|agosto|settembre|ottobre|novembre|dicembre)\b/gi;
  return text.replace(re, (whole, wd: string, day: string, month: string) => {
    const normalizedWd = WEEKDAY_ALIASES[wd.toLowerCase()] ?? wd.toLowerCase();
    const expected = weekdayFor(parseInt(day, 10), month, year);
    if (!expected) return whole;
    if (expected === normalizedWd) return whole;
    // Preserva la capitalizzazione del primo carattere.
    const capitalized =
      wd.charAt(0) === wd.charAt(0).toUpperCase()
        ? expected.charAt(0).toUpperCase() + expected.slice(1)
        : expected;
    return `${capitalized} ${day} ${month}`;
  });
}
