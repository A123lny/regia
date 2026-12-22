"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { scheduleContentDraft } from "@/modules/m03-editorial/public";

function nowLocalIso(): string {
  const now = new Date();
  now.setMinutes(now.getMinutes() - now.getTimezoneOffset());
  return now.toISOString().slice(0, 16);
}

export function ScheduleDraftForm({ draftId }: { draftId: string }) {
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const minAttr = nowLocalIso();

  return (
    <form
      className="space-y-3 rounded-lg border border-border bg-surface p-4"
      action={async (formData: FormData) => {
        setError(null);
        setPending(true);
        try {
          const raw = String(formData.get("scheduledAt") ?? "");
          if (!raw) {
            setError("Seleziona una data e ora");
            return;
          }
          // Il valore di datetime-local è senza timezone: interpretalo come locale.
          const local = new Date(raw);
          if (Number.isNaN(local.getTime())) {
            setError("Data non valida");
            return;
          }
          await scheduleContentDraft(draftId, local.toISOString());
        } catch (e) {
          setError((e as Error).message);
        } finally {
          setPending(false);
        }
      }}
    >
      <div className="space-y-1.5">
        <Label htmlFor="scheduledAt">Data e ora di pubblicazione</Label>
        <Input
          id="scheduledAt"
          name="scheduledAt"
          type="datetime-local"
          min={minAttr}
          required
          disabled={pending}
        />
        <p className="text-xs text-text-muted">
          Il cron esterno controlla ogni 5 minuti e pubblica <strong>solo</strong> bozze del
          marchio con l&apos;interruttore &quot;Pubblicazione automatica&quot; acceso
          (Impostazioni &rarr; Pubblicazione automatica) e con orario entro gli ultimi 30
          minuti. Bozze scadute da pi&ugrave; di 30 minuti vanno riprogrammate a mano.
          Oppure usa &quot;Pubblica ora&quot; dalla scheda bozza.
        </p>
      </div>

      {error && (
        <div className="rounded-md border border-danger/30 bg-danger/10 p-2 text-sm text-danger">
          {error}
        </div>
      )}

      <div className="flex justify-end">
        <Button
          type="submit"
          disabled={pending}
          className="bg-primary text-white hover:bg-primary-hover"
        >
          {pending ? "Programmando…" : "Programma"}
        </Button>
      </div>
    </form>
  );
}
