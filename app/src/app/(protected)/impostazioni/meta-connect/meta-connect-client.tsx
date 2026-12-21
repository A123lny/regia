"use client";

// Picker: lista delle Facebook Pages autorizzate dall'utente. L'utente
// clicca una Page, premi "Collega", il server sala in brand_social_accounts.

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, Loader2, AlertCircle } from "lucide-react";
import {
  completeMetaConnectionAction,
  cancelMetaConnectionAction,
} from "./meta-connect-actions";

type PageItem = {
  id: string;
  name: string;
  category: string | null;
  igLinked: boolean;
  igUsername: string | null;
  linkedToOtherBrand?: string | null;
};

export function MetaConnectClient({
  pages,
  preselectedId,
}: {
  pages: PageItem[];
  preselectedId: string | null;
}) {
  const router = useRouter();
  // Blocco AO: preselezione per name similarity server-side (es. brand
  // "Stazione" → Pagina "Stazione Eni ..."). Se nessun match ragionevole,
  // null — l'utente deve scegliere esplicitamente.
  const [selectedId, setSelectedId] = useState<string | null>(preselectedId);
  const selectedPage = pages.find((p) => p.id === selectedId) ?? null;
  const duplicateWarning = selectedPage?.linkedToOtherBrand ?? null;
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ pageName: string; igUsername: string | null } | null>(
    null,
  );
  const [pending, startTransition] = useTransition();

  function handleConnect() {
    if (!selectedId) return;
    // Blocco AO: se la Pagina è già collegata a un ALTRO brand della
    // stessa org, chiedi conferma esplicita.
    if (duplicateWarning) {
      const ok = confirm(
        `La Pagina "${selectedPage?.name ?? ""}" è già collegata al marchio "${duplicateWarning}".\n\nSe la colleghi anche qui, le pubblicazioni di entrambi i marchi andranno sulla stessa Pagina Facebook.\n\nContinuare?`,
      );
      if (!ok) return;
    }
    setError(null);
    startTransition(async () => {
      const r = await completeMetaConnectionAction({ pageId: selectedId });
      if (!r.ok) {
        setError(r.error);
        return;
      }
      setDone({ pageName: r.pageName, igUsername: r.igUsername });
      setTimeout(() => router.push("/impostazioni"), 1500);
    });
  }

  function handleCancel() {
    startTransition(async () => {
      await cancelMetaConnectionAction();
      router.push("/impostazioni");
    });
  }

  if (pages.length === 0) {
    return (
      <div className="rounded-md border border-amber-400/50 bg-amber-50 p-4 text-sm text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">
        <div className="flex items-start gap-2">
          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" />
          <div>
            <div className="font-medium">Nessuna Pagina Facebook trovata.</div>
            <p className="mt-1">
              L&apos;account Facebook che ha autorizzato Regìa non amministra Pagine.
              Collega una Pagina al tuo profilo, oppure autorizza con un account che ne
              amministri almeno una, e riprova.
            </p>
            <button
              type="button"
              onClick={handleCancel}
              className="mt-3 inline-flex items-center gap-1 rounded-md border border-amber-600/40 bg-white px-2.5 py-1 text-xs font-medium hover:bg-amber-50"
            >
              Torna a Impostazioni
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (done) {
    return (
      <div className="rounded-md border border-success/40 bg-success/10 p-4 text-sm text-success">
        <div className="flex items-start gap-2">
          <Check className="mt-0.5 h-5 w-5 shrink-0" />
          <div>
            <div className="font-medium">Collegato ✓</div>
            <p className="mt-1">
              Facebook Page <strong>{done.pageName}</strong>
              {done.igUsername ? (
                <>
                  {" "}
                  e Instagram <strong>@{done.igUsername}</strong>
                </>
              ) : null}{" "}
              collegati al marchio. Torno a Impostazioni…
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {error && (
        <div className="rounded-md border border-danger/30 bg-danger/10 px-3 py-2 text-sm text-danger">
          {error}
        </div>
      )}

      <ul className="space-y-2">
        {pages.map((p) => (
          <li key={p.id}>
            <label
              className={`flex cursor-pointer items-center gap-3 rounded-md border p-3 transition-colors ${
                selectedId === p.id
                  ? "border-primary bg-primary/5"
                  : "border-border bg-surface hover:border-primary/40"
              }`}
            >
              <input
                type="radio"
                name="page"
                value={p.id}
                checked={selectedId === p.id}
                onChange={() => setSelectedId(p.id)}
                disabled={pending}
                className="h-4 w-4"
              />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 text-sm font-medium text-text">
                  <span
                    className="inline-block h-3 w-3 shrink-0 rounded-full"
                    style={{ backgroundColor: "#1877F2" }}
                    aria-hidden="true"
                  />
                  {p.name}
                  {p.category && (
                    <span className="text-[11px] font-normal text-text-muted">
                      · {p.category}
                    </span>
                  )}
                </div>
                {p.igLinked ? (
                  <div className="mt-0.5 flex items-center gap-1 text-[11px] text-text-muted">
                    <span
                      className="inline-block h-2 w-2 rounded-full"
                      style={{ backgroundColor: "#E1306C" }}
                      aria-hidden="true"
                    />
                    IG Business collegato
                    {p.igUsername && (
                      <span className="font-medium">· @{p.igUsername}</span>
                    )}
                  </div>
                ) : (
                  <div className="mt-0.5 text-[11px] text-text-muted/70">
                    Nessun account Instagram Business collegato alla Pagina.
                  </div>
                )}
                {p.linkedToOtherBrand && (
                  <div className="mt-1 flex items-center gap-1 rounded-md border border-amber-400/40 bg-amber-50 px-2 py-0.5 text-[10px] font-medium text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">
                    <AlertCircle className="h-3 w-3 shrink-0" />
                    Già collegata al marchio <strong>{p.linkedToOtherBrand}</strong>
                  </div>
                )}
                {preselectedId === p.id && (
                  <div className="mt-1 text-[10px] italic text-primary">
                    ⤷ preselezionata perché il nome somiglia al marchio
                  </div>
                )}
              </div>
            </label>
          </li>
        ))}
      </ul>

      <div className="flex items-center justify-between pt-2">
        <button
          type="button"
          onClick={handleCancel}
          disabled={pending}
          className="text-xs text-text-muted underline hover:text-text disabled:opacity-50"
        >
          Annulla
        </button>
        <button
          type="button"
          onClick={handleConnect}
          disabled={!selectedId || pending}
          className="inline-flex items-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-medium text-white hover:bg-primary-hover disabled:opacity-50"
        >
          {pending ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" /> Collego…
            </>
          ) : (
            <>
              <Check className="h-4 w-4" /> Collega questa Pagina
            </>
          )}
        </button>
      </div>
    </div>
  );
}
