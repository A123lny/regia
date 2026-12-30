"use client";

// Lista marchi con tetto MENSILE Meta Ads + interruttore per-marchio.
// Si innesta su M13 advertising_budgets(brand, 'social_sponsored').
// Interruttore spento di default: l'Owner lo accende esplicitamente.

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, Loader2, Power } from "lucide-react";
import {
  upsertAdvertisingBudgetAction,
  toggleAdvertisingCategoryAction,
} from "@/modules/m13-governance/public";

type BrandBudget = {
  brandId: string;
  brandSlug: string;
  brandDisplayName: string;
  brandColor: string;
  monthlyCapCents: number;
  enabled: boolean;
  monthSpentCents: number;
  monthEstimatedCents: number;
  remainingCents: number;
  // Blocco AT: info ad account Meta + spend_cap reale (null se ancora da sync).
  adAccountId: string | null;
  adAccountName: string | null;
  adAccountStatus: number | null;
  adAccountHasPayment: boolean | null;
  metaSpendCapCents: number | null;
};

function centsToEurInput(cents: number): string {
  return (cents / 100).toLocaleString("it-IT", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function eurInputToCents(raw: string): number | null {
  const n = Number(raw.replace(".", "").replace(",", "."));
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.round(n * 100);
}

const DEFAULT_MONTHLY_CAP_EUR = 250;

export function BrandMonthlyBudgetsClient({ brands }: { brands: BrandBudget[] }) {
  const router = useRouter();
  const [draftCaps, setDraftCaps] = useState<Record<string, string>>(() => {
    const m: Record<string, string> = {};
    for (const b of brands) {
      m[b.brandId] = b.monthlyCapCents > 0
        ? centsToEurInput(b.monthlyCapCents)
        : centsToEurInput(DEFAULT_MONTHLY_CAP_EUR * 100);
    }
    return m;
  });
  const [busyBrandId, setBusyBrandId] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function saveCap(brandId: string) {
    const cents = eurInputToCents(draftCaps[brandId] ?? "");
    if (cents === null) {
      setError("Importo non valido.");
      return;
    }
    if (cents > 100_000_00) {
      setError("Tetto mensile troppo alto (max 100.000 €).");
      return;
    }
    setError(null);
    setBusyBrandId(brandId);
    startTransition(async () => {
      const r = await upsertAdvertisingBudgetAction({
        brandId,
        category: "social_sponsored",
        monthlyCapCents: cents,
      });
      setBusyBrandId(null);
      if (r.ok) {
        router.refresh();
      } else {
        setError(r.error);
      }
    });
  }

  function toggleEnabled(brandId: string, current: boolean) {
    setError(null);
    setBusyBrandId(brandId);
    startTransition(async () => {
      const r = await toggleAdvertisingCategoryAction({
        brandId,
        category: "social_sponsored",
        enabled: !current,
      });
      setBusyBrandId(null);
      if (r.ok) {
        router.refresh();
      } else {
        setError(r.error);
      }
    });
  }

  return (
    <section className="rounded-lg border border-border bg-surface p-4">
      <header className="mb-3">
        <h2 className="text-sm font-semibold text-text">Tetto mensile per marchio</h2>
        <p className="mt-1 text-[11px] text-text-muted">
          Limite di spesa mensile per Meta Ads, impostato <strong>per ogni marchio</strong>.
          Default 250 &euro;. L&apos;interruttore &egrave; spento di default: nessuna
          campagna parte fino a quando non l&apos;hai acceso tu esplicitamente.
        </p>
      </header>
      <div className="space-y-3">
        {brands.map((b) => {
          const spentPct =
            b.monthlyCapCents > 0
              ? Math.min(100, Math.round((b.monthSpentCents / b.monthlyCapCents) * 100))
              : 0;
          return (
            <div
              key={b.brandId}
              className="rounded-md border border-border bg-surface-muted/40 p-3"
            >
              <div className="mb-2 flex items-center gap-2">
                <span
                  className="inline-block h-3 w-3 shrink-0 rounded-full"
                  style={{ backgroundColor: b.brandColor }}
                  aria-hidden="true"
                />
                <span className="font-medium text-text">{b.brandDisplayName}</span>
                {b.enabled ? (
                  <span className="rounded-full border border-success/40 bg-success/10 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-widest text-success">
                    acceso
                  </span>
                ) : (
                  <span className="rounded-full border border-border bg-surface px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-widest text-text-muted">
                    spento
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-end gap-2">
                <label className="block">
                  <span className="mb-1 block text-[10px] uppercase tracking-wide text-text-muted">
                    Tetto mensile (&euro;)
                  </span>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={draftCaps[b.brandId] ?? ""}
                    onChange={(e) =>
                      setDraftCaps((m) => ({ ...m, [b.brandId]: e.target.value }))
                    }
                    disabled={pending && busyBrandId === b.brandId}
                    className="w-28 rounded-md border border-border bg-bg px-2 py-1 text-sm"
                  />
                </label>
                <button
                  type="button"
                  onClick={() => saveCap(b.brandId)}
                  disabled={pending}
                  className="inline-flex items-center gap-1 rounded-md bg-primary px-2.5 py-1.5 text-xs font-medium text-white hover:bg-primary-hover disabled:opacity-50"
                >
                  {pending && busyBrandId === b.brandId ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Check className="h-3.5 w-3.5" />
                  )}
                  Salva
                </button>
                <button
                  type="button"
                  onClick={() => toggleEnabled(b.brandId, b.enabled)}
                  disabled={pending}
                  className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-xs font-bold uppercase tracking-widest disabled:opacity-50 ${
                    b.enabled
                      ? "border border-border bg-surface text-text hover:border-danger/40 hover:text-danger"
                      : "bg-success text-white hover:bg-success/90"
                  }`}
                >
                  {pending && busyBrandId === b.brandId ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Power className="h-3.5 w-3.5" />
                  )}
                  {b.enabled ? "Spegni" : "Accendi"}
                </button>
              </div>
              {b.monthlyCapCents > 0 && (
                <div className="mt-2">
                  <div className="h-1.5 w-full rounded-full bg-surface">
                    <div
                      className="h-1.5 rounded-full bg-primary"
                      style={{ width: `${spentPct}%`, backgroundColor: b.brandColor }}
                    />
                  </div>
                  <div className="mt-1 text-[10px] text-text-muted">
                    Speso questo mese: {centsToEurInput(b.monthSpentCents)}&euro; / {" "}
                    {centsToEurInput(b.monthlyCapCents)}&euro;
                    {b.monthEstimatedCents > 0 && (
                      <>
                        {" "}+ {centsToEurInput(b.monthEstimatedCents)}&euro; stimato dalle attive
                      </>
                    )}
                    &nbsp;&middot; residuo {centsToEurInput(b.remainingCents)}&euro;
                  </div>
                </div>
              )}

              {/* Blocco AT: info ad account Meta (se collegato) + spend_cap
                  reale confrontato con il tetto Regia. Il PIU' BASSO vince. */}
              {b.adAccountId ? (
                (() => {
                  const regiaCapEur = b.monthlyCapCents / 100;
                  const metaCapEur =
                    b.metaSpendCapCents !== null ? b.metaSpendCapCents / 100 : null;
                  const effectiveCapEur =
                    metaCapEur !== null ? Math.min(regiaCapEur, metaCapEur) : regiaCapEur;
                  const effectiveSource =
                    metaCapEur === null
                      ? "Regia"
                      : metaCapEur < regiaCapEur
                        ? "Meta spend_cap"
                        : "Regia";
                  return (
                    <div className="mt-2 rounded-md border border-border bg-surface px-2 py-1.5 text-[10px] text-text-muted">
                      <div>
                        Account Meta: <code>{b.adAccountId}</code>
                        {b.adAccountName && <> &middot; {b.adAccountName}</>}
                        {b.adAccountStatus !== null && b.adAccountStatus !== 1 && (
                          <span className="ml-1 rounded-full border border-danger/40 bg-danger/10 px-1 py-0 text-[9px] font-bold uppercase tracking-widest text-danger">
                            stato {b.adAccountStatus} (non attivo)
                          </span>
                        )}
                        {b.adAccountHasPayment === false && (
                          <span className="ml-1 rounded-full border border-amber-400/50 bg-amber-100/60 px-1 py-0 text-[9px] font-bold uppercase tracking-widest text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">
                            no pagamento
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5">
                        Tetto Regia: {regiaCapEur.toLocaleString("it-IT")}&euro;/mese &middot;{" "}
                        Meta spend_cap:{" "}
                        {metaCapEur !== null ? (
                          <>{metaCapEur.toLocaleString("it-IT")}&euro;/mese</>
                        ) : (
                          <em>da sincronizzare al prossimo Ricollega</em>
                        )}
                      </div>
                      <div className="mt-0.5 font-medium text-text">
                        Tetto effettivo: {effectiveCapEur.toLocaleString("it-IT")}&euro;/mese{" "}
                        <span className="opacity-70">(dal {effectiveSource})</span>
                      </div>
                    </div>
                  );
                })()
              ) : (
                <div className="mt-2 rounded-md border border-amber-400/50 bg-amber-50/60 px-2 py-1.5 text-[10px] text-amber-900 dark:bg-amber-500/5 dark:text-amber-200">
                  Account pubblicitario Meta <strong>non collegato</strong>. Vai in
                  Impostazioni &rarr; Account social &rarr; Facebook &rarr; Ricollega e
                  scegli l&apos;account al secondo step. Senza, le sponsorizzate non
                  partono.
                </div>
              )}
            </div>
          );
        })}
      </div>
      {error && (
        <div className="mt-3 rounded-md border border-danger/30 bg-danger/10 px-3 py-2 text-xs text-danger">
          {error}
        </div>
      )}
    </section>
  );
}
