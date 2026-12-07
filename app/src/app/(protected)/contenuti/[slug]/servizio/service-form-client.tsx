"use client";

// Form avviso rapido.
// Textarea single-shot: input → generateServiceCommunication → redirect al draft creato.

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Zap, Loader2 } from "lucide-react";
import { generateServiceCommunication } from "@/modules/m03-editorial/public";

// Esempi contestualizzati per tipo di marchio. Prima erano uguali per tutti
// e proponevano "stop consegne" / "cambio gomme" anche alla stazione Eni.
// Lo slug determina il set: le stazioni (eni*) vedono esempi carburante/
// officina; i ristoranti vedono esempi consegne/ristorante.
const EXAMPLES_BY_KIND: Record<"gas_station" | "restaurant" | "generic", string[]> = {
  gas_station: [
    "pompa gasolio fuori servizio fino a domani mattina",
    "apertura ritardata martedì alle 7:30 per manutenzione",
    "car wash chiuso oggi, riapre domani",
    "nuovo listino caffè al bar a partire da lunedì",
  ],
  restaurant: [
    "chiuso venerdì 27 per formazione, riapertura sabato mattina",
    "domenica orario ridotto 8-14",
    "stop consegne oggi zone alte per neve, riprendiamo domani",
    "menù speciale san Valentino, prenotazioni aperte",
  ],
  generic: [
    "chiuso venerdì per formazione, riapertura sabato",
    "orario ridotto domenica 8-14",
    "variazione orario a partire dalla prossima settimana",
    "novità in arrivo nei prossimi giorni",
  ],
};

function examplesForBrand(brandSlug: string): string[] {
  const s = brandSlug.toLowerCase();
  // Eni / stazioni di servizio.
  if (/\beni\b|stazione|carburant/.test(s)) return EXAMPLES_BY_KIND.gas_station;
  // Lenny / ristoranti (match sui nostri brand noti o keyword).
  if (/lenny|ristorant|pizz|burger|kebab|sushi|trattoria|osteria/.test(s)) {
    return EXAMPLES_BY_KIND.restaurant;
  }
  return EXAMPLES_BY_KIND.generic;
}

export function ServiceFormClient({ brandId, brandSlug }: { brandId: string; brandSlug: string }) {
  const EXAMPLES = examplesForBrand(brandSlug);
  const router = useRouter();
  const [input, setInput] = useState<string>("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, startTransition] = useTransition();

  const canSubmit = input.trim().length >= 3 && input.trim().length <= 500 && !submitting;

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    startTransition(async () => {
      try {
        const result = await generateServiceCommunication(brandId, input);
        if (result.ok) {
          router.push(`/contenuti/${brandSlug}/${result.draft.id}`);
        } else {
          setError(result.error);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : "Errore imprevisto");
      }
    });
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      {submitting && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-md rounded-xl border border-border bg-surface p-6 text-center shadow-2xl">
            <Loader2 className="mx-auto mb-4 h-10 w-10 animate-spin text-warning" />
            <h3
              className="mb-2 text-lg font-bold text-text"
              style={{ fontFamily: "var(--font-bricolage)" }}
            >
              Genero il post di servizio
            </h3>
            <p className="text-sm text-text-muted">Pochi secondi.</p>
          </div>
        </div>
      )}

      {error && (
        <div className="rounded-md border border-danger/30 bg-danger/10 px-3 py-2 text-sm text-danger">
          {error}
        </div>
      )}

      <div>
        <label
          htmlFor="ownerInput"
          className="mb-2 block text-xs font-medium uppercase tracking-wide text-text-muted"
        >
          Dettami la situazione (poche parole bastano)
        </label>
        <textarea
          id="ownerInput"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          rows={3}
          maxLength={500}
          placeholder={`es. ${EXAMPLES[0]}`}
          className="w-full rounded-md border border-border bg-bg px-3 py-2 text-sm text-text focus:border-primary focus:outline-none"
          autoFocus
        />
        <div className="mt-1 flex items-center justify-between text-[11px] text-text-muted">
          <span>Min 3, max 500 caratteri.</span>
          <span>{input.trim().length}/500</span>
        </div>
      </div>

      {/* Esempi cliccabili per velocizzare */}
      <div>
        <p className="mb-2 text-[11px] font-medium uppercase tracking-wide text-text-muted">
          Esempi (clicca per compilare)
        </p>
        <div className="flex flex-wrap gap-1.5">
          {EXAMPLES.map((ex) => (
            <button
              key={ex}
              type="button"
              onClick={() => setInput(ex)}
              disabled={submitting}
              className="rounded-full border border-border bg-surface-muted px-2.5 py-1 text-[11px] text-text-muted hover:border-primary/40 hover:text-text disabled:opacity-50"
            >
              {ex}
            </button>
          ))}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
        <p className="text-[11px] text-text-muted">
          Costo stimato: ~0.001$ · Rispetta brand voice ma senza linguaggio promozionale.
        </p>
        <button
          type="submit"
          disabled={!canSubmit}
          className="inline-flex items-center gap-2 rounded-md bg-warning px-4 py-2 text-sm font-medium text-white hover:opacity-90 disabled:opacity-50"
        >
          <Zap className="h-4 w-4" />
          {submitting ? "Genero..." : "Genera post di servizio"}
        </button>
      </div>
    </form>
  );
}
