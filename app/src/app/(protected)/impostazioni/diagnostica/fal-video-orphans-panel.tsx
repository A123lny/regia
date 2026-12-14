"use client";

// Diagnostica: pannello "Video fal orfani" con lista job in corso >5min
// + bottone "Recupera" per ciascuno e "Recupera tutti".

import { useEffect, useState, useTransition } from "react";
import { Loader2, Film, RefreshCw, Check, AlertCircle } from "lucide-react";
import {
  findPendingFalVideoJobsAction,
  recoverFalVideoJobAction,
  recoverAllPendingFalVideoJobsAction,
  type PendingVideoJobRow,
} from "./fal-video-orphans-actions";

export function FalVideoOrphansPanel() {
  const [items, setItems] = useState<PendingVideoJobRow[] | null>(null);
  const [failedItems, setFailedItems] = useState<PendingVideoJobRow[] | null>(null);
  const [report, setReport] = useState<{ ok: number; fail: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [perJob, setPerJob] = useState<Record<string, string>>({});
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    scan();
  }, []);

  function scan() {
    setError(null);
    startTransition(async () => {
      const r = await findPendingFalVideoJobsAction();
      if (r.ok) {
        setItems(r.items);
        setFailedItems(r.failedItems);
      } else {
        setError(r.error);
      }
    });
  }

  function recoverAll() {
    setError(null);
    setReport(null);
    startTransition(async () => {
      const r = await recoverAllPendingFalVideoJobsAction();
      setReport({ ok: r.succeeded, fail: r.failed });
      scan();
    });
  }

  function recoverOne(jobId: string, force = false) {
    setPerJob((p) => ({ ...p, [jobId]: "⏳ in corso…" }));
    startTransition(async () => {
      const r = await recoverFalVideoJobAction(jobId, { force });
      setPerJob((p) => ({
        ...p,
        [jobId]: r.ok ? `✓ ${r.status}` : `✗ ${r.error.slice(0, 80)}`,
      }));
      if (r.ok && r.status === "succeeded") scan();
    });
  }

  return (
    <div className="rounded-lg border border-border bg-surface p-4">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-sm font-semibold text-text">
          <Film className="h-4 w-4" /> Video fal orfani
        </h3>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={scan}
            disabled={pending}
            className="inline-flex items-center gap-1 rounded-md border border-border bg-bg px-2.5 py-1 text-xs font-medium hover:border-primary/40 disabled:opacity-50"
          >
            <RefreshCw className="h-3 w-3" /> Aggiorna
          </button>
          <button
            type="button"
            onClick={recoverAll}
            disabled={pending || !items || items.length === 0}
            className="inline-flex items-center gap-1 rounded-md bg-primary px-2.5 py-1 text-xs font-medium text-white hover:bg-primary-hover disabled:opacity-50"
          >
            {pending ? <Loader2 className="h-3 w-3 animate-spin" /> : <Check className="h-3 w-3" />}
            Recupera tutti
          </button>
        </div>
      </div>
      <p className="mb-3 text-[11px] text-text-muted">
        Job video fal.ai in coda o in elaborazione da più di 5 minuti. Normalmente il webhook
        completa i job in autonomia; se non arriva, qui li recuperi manualmente (fal viene
        interrogato, il video scaricato e allegato alla bozza).
      </p>

      {error && (
        <div className="mb-2 rounded-md border border-danger/30 bg-danger/10 px-3 py-2 text-xs text-danger">
          {error}
        </div>
      )}
      {report && (
        <div className="mb-2 rounded-md border border-success/30 bg-success/10 px-3 py-2 text-xs text-success">
          Recuperati: {report.ok}. Falliti: {report.fail}.
        </div>
      )}

      {!items ? (
        <p className="text-xs text-text-muted">Carico…</p>
      ) : items.length === 0 ? (
        <p className="text-xs text-text-muted">Nessun job video in sospeso.</p>
      ) : (
        <ul className="space-y-2">
          {items.map((j) => (
            <li key={j.jobId} className="rounded-md border border-border bg-bg p-2 text-xs">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <div className="font-medium text-text">
                    {j.modelId.replace("fal-ai/", "")} · {j.status} · {j.ageMinutes}min fa
                  </div>
                  <div className="truncate text-text-muted">{j.prompt.slice(0, 120)}</div>
                  {j.draftId && (
                    <div className="mt-0.5 text-[10px] text-text-muted/70">Bozza: {j.draftId}</div>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  {perJob[j.jobId] && <span className="text-[11px]">{perJob[j.jobId]}</span>}
                  <button
                    type="button"
                    onClick={() => recoverOne(j.jobId)}
                    disabled={pending}
                    className="inline-flex items-center gap-1 rounded-md border border-primary/40 bg-primary/5 px-2.5 py-1 text-[11px] font-medium text-primary hover:bg-primary/10 disabled:opacity-50"
                  >
                    {pending ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <AlertCircle className="h-3 w-3" />
                    )}
                    Recupera
                  </button>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}

      {/* Sezione job FALLITI ultime 24h.
          - save_side (upload/size/download): bottone "Recupera video già pagato"
            → force recover (nessun nuovo addebito).
          - gen_side (fal ha fallito la generazione): link alla bozza per
            rigenerare (nuovo addebito, con prezzo sul bottone).
          - unknown: fallback con tentativo di recupero. */}
      {failedItems && failedItems.length > 0 && (
        <div className="mt-4 border-t border-border pt-3">
          <h4 className="mb-2 text-xs font-semibold text-danger">
            Video falliti (ultime 24h) — {failedItems.length}
          </h4>
          <ul className="space-y-1">
            {failedItems.map((j) => (
              <li
                key={j.jobId}
                className="rounded-md border border-danger/20 bg-danger/5 p-2 text-[11px]"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="font-medium text-text">
                      {j.modelId.replace("fal-ai/", "")} · {j.ageMinutes}min fa
                    </div>
                    <div className="truncate text-text-muted">
                      {j.errorMessage ?? "Errore sconosciuto"}
                    </div>
                    {j.draftId && (
                      <div className="mt-0.5 text-[10px] text-text-muted/70">
                        Bozza: {j.draftId}
                      </div>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    {perJob[j.jobId] && <span className="text-[11px]">{perJob[j.jobId]}</span>}
                    {j.failureKind === "gen_side" && j.draftId ? (
                      <a
                        href={`/contenuti/piano?draftId=${encodeURIComponent(j.draftId)}`}
                        onClick={(e) => {
                          const ok = confirm(
                            `Rigenerare questo video addebita $${(j.rerunCostUsd ?? 0).toFixed(2)}.\n\nConfermi di aprire la bozza per rigenerare?`,
                          );
                          if (!ok) e.preventDefault();
                        }}
                        className="inline-flex items-center gap-1 rounded-md border border-danger/40 bg-danger/5 px-2 py-0.5 text-[10px] font-medium text-danger hover:bg-danger/10"
                      >
                        <AlertCircle className="h-3 w-3" />
                        Rigenera — ${(j.rerunCostUsd ?? 0).toFixed(2)}
                      </a>
                    ) : (
                      <button
                        type="button"
                        onClick={() => recoverOne(j.jobId, true)}
                        disabled={pending}
                        title={
                          j.failureKind === "save_side"
                            ? "fal ha prodotto il video (già pagato). Lo riscarichiamo dalla queue."
                            : "Interroga di nuovo fal; se il video c'è lo scarica."
                        }
                        className="inline-flex items-center gap-1 rounded-md border border-primary/40 bg-primary/5 px-2 py-0.5 text-[10px] font-medium text-primary hover:bg-primary/10 disabled:opacity-50"
                      >
                        {pending ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <RefreshCw className="h-3 w-3" />
                        )}
                        {j.failureKind === "save_side" ? "Recupera video già pagato" : "Riprova"}
                      </button>
                    )}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
