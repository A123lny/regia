"use client";

// Form rifiuto bozza con validazione client-side esplicita.
// Prima era inline nel page.tsx (server component) con `required` HTML5:
// quando la textarea era vuota il submit non partiva ma non appariva
// alcun messaggio visibile all'utente (percepito come "non fa nulla").

import { useState, useTransition } from "react";
import { X, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { rejectContentDraft } from "@/modules/m03-editorial/public";

type Props = { draftId: string };

export function RejectDraftForm({ draftId }: Props) {
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = reason.trim();
    if (trimmed.length === 0) {
      setError("Inserisci un motivo.");
      return;
    }
    if (trimmed.length > 500) {
      setError("Il motivo è troppo lungo (max 500 caratteri).");
      return;
    }
    setError(null);
    startTransition(async () => {
      try {
        await rejectContentDraft(draftId, trimmed);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Errore nel rifiuto.");
      }
    });
  }

  return (
    <details className="flex-1 rounded-lg border border-border bg-surface p-4">
      <summary className="cursor-pointer text-sm font-medium text-danger">
        <X className="mr-1 inline h-4 w-4" /> Rifiuta con motivo
      </summary>
      <form onSubmit={handleSubmit} className="mt-3 space-y-2">
        <Label htmlFor="reason">Motivo (obbligatorio, 1-500 caratteri)</Label>
        <Textarea
          id="reason"
          name="reason"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          maxLength={500}
          rows={3}
          placeholder="Es. Tono troppo formale, mancano dettagli sulla promozione"
        />
        {error && (
          <p role="alert" className="text-xs text-danger">
            {error}
          </p>
        )}
        <div className="flex justify-end">
          <Button
            type="submit"
            disabled={pending}
            className="bg-danger text-white hover:bg-danger/90 disabled:opacity-50"
          >
            {pending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Conferma rifiuto
          </Button>
        </div>
      </form>
    </details>
  );
}
