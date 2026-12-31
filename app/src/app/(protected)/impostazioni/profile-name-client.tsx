"use client";

// Blocco AV: input Nome con salvataggio inline. Usato in "Il tuo profilo".

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, Loader2 } from "lucide-react";
import { updateProfileDisplayNameAction } from "./profile-name-actions";

export function ProfileNameClient({ initialName }: { initialName: string }) {
  const router = useRouter();
  const [name, setName] = useState(initialName);
  const [status, setStatus] = useState<{ ok: boolean; msg: string } | null>(null);
  const [pending, startTransition] = useTransition();

  function save() {
    setStatus(null);
    startTransition(async () => {
      const r = await updateProfileDisplayNameAction({ displayName: name });
      if (r.ok) {
        setStatus({ ok: true, msg: name.trim() ? "Nome salvato." : "Nome rimosso." });
        router.refresh();
      } else {
        setStatus({ ok: false, msg: r.error ?? "Errore." });
      }
    });
  }

  const dirty = (name.trim() || null) !== (initialName.trim() || null);

  return (
    <div className="flex flex-col gap-1">
      <span className="text-xs font-medium uppercase tracking-wide text-text-muted">
        Nome (usato nel saluto)
      </span>
      <div className="flex items-start gap-2">
        <input
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="es. Andrea"
          disabled={pending}
          maxLength={60}
          className="flex-1 rounded-md border border-border bg-bg px-3 py-1.5 text-sm text-text disabled:opacity-50"
        />
        <button
          type="button"
          onClick={save}
          disabled={pending || !dirty}
          className="inline-flex shrink-0 items-center gap-1 rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-white hover:bg-primary-hover disabled:opacity-50"
        >
          {pending ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Check className="h-3.5 w-3.5" />
          )}
          Salva
        </button>
      </div>
      {status && (
        <span
          className={`text-[11px] ${status.ok ? "text-success" : "text-danger"}`}
        >
          {status.msg}
        </span>
      )}
    </div>
  );
}
