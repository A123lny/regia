"use client";

// Client UI:
//  1) Interruttore "Pubblicazione automatica" per marchio (OFF di default).
//  2) Lista "In uscita": tutte le bozze scheduled+non-pubblicate, con badge
//     seed/interruttore spento in evidenza.
//  3) Lista "Scaduti da riprogrammare": scheduled_at < now - 30min. Pulsante
//     "Rimanda in Da approvare" chiama unscheduleContentDraft.

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { AlertTriangle, Calendar, Loader2, Power, RotateCcw } from "lucide-react";
import { updateBrand } from "@/modules/m02-brand/public";
import { unscheduleContentDraft } from "@/modules/m03-editorial/public";

type BrandRow = {
  id: string;
  slug: string;
  displayName: string;
  color: string;
  autoPublishFacebookEnabled: boolean;
};

type ScheduledPreview = {
  id: string;
  brandSlug: string;
  brandDisplayName: string;
  brandColor: string;
  themeInput: string;
  scheduledAt: string | null;
  isSeed: boolean;
  brandAutoPublishEnabled: boolean;
};

type ScheduledOverdue = {
  id: string;
  brandSlug: string;
  brandDisplayName: string;
  brandColor: string;
  themeInput: string;
  scheduledAt: string | null;
  isSeed: boolean;
};

function formatDT(iso: string | null): string {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleString("it-IT", {
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return iso;
  }
}

export function PublicationAutomationClient(props: {
  brands: BrandRow[];
  inUscita: ScheduledPreview[];
  scaduti: ScheduledOverdue[];
}) {
  const router = useRouter();
  const [busyBrandId, setBusyBrandId] = useState<string | null>(null);
  const [busyDraftId, setBusyDraftId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function toggleBrandAutoPublish(brandId: string, next: boolean) {
    setError(null);
    if (next) {
      if (
        !confirm(
          "Accendere la pubblicazione automatica: tra 5 minuti al massimo potrebbero partire bozze già programmate per questo marchio. Verifica la lista 'In uscita' prima di continuare.",
        )
      )
        return;
    }
    setBusyBrandId(brandId);
    startTransition(async () => {
      try {
        await updateBrand(brandId, { autoPublishFacebookEnabled: next });
        router.refresh();
      } catch (e) {
        setError(e instanceof Error ? e.message : "Errore salvataggio toggle.");
      } finally {
        setBusyBrandId(null);
      }
    });
  }

  function rescheduleManually(draftId: string) {
    setError(null);
    if (
      !confirm(
        "Rimettere la bozza in 'Da approvare'? Perderai la programmazione corrente. Devi riprogrammarla a mano.",
      )
    )
      return;
    setBusyDraftId(draftId);
    startTransition(async () => {
      try {
        await unscheduleContentDraft(draftId);
        router.refresh();
      } catch (e) {
        setError(e instanceof Error ? e.message : "Errore unschedule.");
      } finally {
        setBusyDraftId(null);
      }
    });
  }

  return (
    <div className="space-y-6">
      {error && (
        <div className="rounded-md border border-danger/30 bg-danger/10 px-3 py-2 text-xs text-danger">
          {error}
        </div>
      )}

      {/* Interruttori per marchio */}
      <section className="rounded-lg border border-border bg-surface p-4">
        <h2 className="mb-3 text-sm font-semibold text-text">Interruttore per marchio</h2>
        <div className="space-y-2">
          {props.brands.map((b) => (
            <div
              key={b.id}
              className="flex items-center justify-between rounded-md border border-border bg-surface-muted/40 px-3 py-2"
            >
              <div className="flex items-center gap-2">
                <span
                  className="inline-block h-3 w-3 rounded-full"
                  style={{ backgroundColor: b.color }}
                />
                <span className="text-sm font-medium text-text">{b.displayName}</span>
                {b.autoPublishFacebookEnabled ? (
                  <span className="rounded-full border border-success/40 bg-success/10 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-widest text-success">
                    acceso
                  </span>
                ) : (
                  <span className="rounded-full border border-border bg-surface px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-widest text-text-muted">
                    spento
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={() => toggleBrandAutoPublish(b.id, !b.autoPublishFacebookEnabled)}
                disabled={pending}
                className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-bold uppercase tracking-widest disabled:opacity-50 ${
                  b.autoPublishFacebookEnabled
                    ? "border border-border bg-surface text-text hover:border-danger/40 hover:text-danger"
                    : "bg-success text-white hover:bg-success/90"
                }`}
              >
                {pending && busyBrandId === b.id ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Power className="h-3.5 w-3.5" />
                )}
                {b.autoPublishFacebookEnabled ? "Spegni" : "Accendi"}
              </button>
            </div>
          ))}
        </div>
      </section>

      {/* In uscita */}
      <section className="rounded-lg border border-border bg-surface p-4">
        <div className="mb-3 flex items-center gap-2">
          <Calendar className="h-4 w-4 text-primary" />
          <h2 className="text-sm font-semibold text-text">
            In uscita ({props.inUscita.length})
          </h2>
        </div>
        <p className="mb-3 text-[11px] text-text-muted">
          Tutte le bozze <strong>programmate</strong> non ancora pubblicate. Accanto a
          ciascuna: indicatore se partir&agrave; davvero (marchio con interruttore acceso +
          non marcate come dati di prova + nella finestra) oppure perch&eacute; verr&agrave; ignorata.
        </p>
        {props.inUscita.length === 0 ? (
          <div className="text-xs text-text-muted">Nessuna bozza programmata.</div>
        ) : (
          <ul className="space-y-2">
            {props.inUscita.map((d) => {
              const willPublish = d.brandAutoPublishEnabled && !d.isSeed;
              return (
                <li
                  key={d.id}
                  className="flex items-start justify-between gap-3 rounded-md border border-border bg-surface-muted/40 px-3 py-2"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span
                        className="inline-block h-2 w-2 rounded-full"
                        style={{ backgroundColor: d.brandColor }}
                      />
                      <span className="text-[11px] font-medium text-text">
                        {d.brandDisplayName}
                      </span>
                      <span className="text-[11px] text-text-muted">
                        &middot; {formatDT(d.scheduledAt)}
                      </span>
                      {d.isSeed && (
                        <span className="rounded-full border border-amber-400/50 bg-amber-100/60 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-widest text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">
                          DATO DI PROVA
                        </span>
                      )}
                      {!d.brandAutoPublishEnabled && (
                        <span className="rounded-full border border-border bg-surface px-1.5 py-0.5 text-[9px] font-medium uppercase tracking-widest text-text-muted">
                          marchio spento
                        </span>
                      )}
                      {willPublish && (
                        <span className="rounded-full border border-success/40 bg-success/10 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-widest text-success">
                          partir&agrave;
                        </span>
                      )}
                    </div>
                    <Link
                      href={`/contenuti/${d.brandSlug}/${d.id}`}
                      className="mt-0.5 block truncate text-xs text-text hover:underline"
                    >
                      {d.themeInput}
                    </Link>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* Scaduti */}
      <section className="rounded-lg border-2 border-amber-400/50 bg-amber-50/70 p-4 dark:bg-amber-500/5">
        <div className="mb-3 flex items-center gap-2">
          <AlertTriangle className="h-4 w-4 text-amber-700" />
          <h2 className="text-sm font-semibold text-amber-900 dark:text-amber-200">
            Scaduti da riprogrammare ({props.scaduti.length})
          </h2>
        </div>
        <p className="mb-3 text-[11px] text-amber-900/80 dark:text-amber-200/70">
          Bozze con orario di pubblicazione scaduto da pi&ugrave; di 30 minuti. Il sistema
          NON le pubblicher&agrave;. Rimandale manualmente in &quot;Da approvare&quot; e
          decidi se riprogrammare o archiviare.
        </p>
        {props.scaduti.length === 0 ? (
          <div className="text-xs text-text-muted">Nessuna bozza scaduta.</div>
        ) : (
          <ul className="space-y-2">
            {props.scaduti.map((d) => (
              <li
                key={d.id}
                className="flex items-start justify-between gap-3 rounded-md border border-amber-400/40 bg-white/60 px-3 py-2 dark:bg-black/20"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span
                      className="inline-block h-2 w-2 rounded-full"
                      style={{ backgroundColor: d.brandColor }}
                    />
                    <span className="text-[11px] font-medium text-text">
                      {d.brandDisplayName}
                    </span>
                    <span className="text-[11px] text-text-muted">
                      &middot; scaduto {formatDT(d.scheduledAt)}
                    </span>
                    {d.isSeed && (
                      <span className="rounded-full border border-amber-400/50 bg-amber-100/60 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-widest text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">
                        SEED
                      </span>
                    )}
                  </div>
                  <Link
                    href={`/contenuti/${d.brandSlug}/${d.id}`}
                    className="mt-0.5 block truncate text-xs text-text hover:underline"
                  >
                    {d.themeInput}
                  </Link>
                </div>
                <button
                  type="button"
                  onClick={() => rescheduleManually(d.id)}
                  disabled={pending}
                  className="inline-flex items-center gap-1 rounded-md border border-amber-400/50 bg-amber-100/60 px-2 py-1 text-[11px] font-medium text-amber-900 hover:bg-amber-200/60 disabled:opacity-50 dark:bg-amber-500/10 dark:text-amber-200"
                >
                  {pending && busyDraftId === d.id ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <RotateCcw className="h-3 w-3" />
                  )}
                  Rimanda in Da approvare
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
