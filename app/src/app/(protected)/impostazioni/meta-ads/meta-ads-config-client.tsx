"use client";

// Client UI della pagina /impostazioni/meta-ads: 2 card.
//   1) Tetti: tetto singola campagna + durata massima.
//   2) STOP globale: interruttore rosso "Blocca sponsorizzazioni" con motivazione.

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, Check, Loader2, PowerOff, Shield, Zap } from "lucide-react";
import {
  updateAdsOrgConfigAction,
  setAdsGlobalStopAction,
  setMetaAppLiveModeAction,
} from "@/modules/m13-governance/public";

type Props = {
  singleCampaignCapCents: number;
  maxDurationDays: number;
  globalStopEnabled: boolean;
  globalStopAt: string | null;
  globalStopReason: string | null;
  metaAppLiveMode: boolean;
  metaAppLiveModeUpdatedAt: string | null;
};

function centsToEur(cents: number): string {
  return (cents / 100).toLocaleString("it-IT", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function eurInputToCents(raw: string): number | null {
  const n = Number(raw.replace(",", "."));
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.round(n * 100);
}

export function MetaAdsConfigClient(props: Props) {
  const router = useRouter();
  const [capEur, setCapEur] = useState(centsToEur(props.singleCampaignCapCents));
  const [maxDays, setMaxDays] = useState(String(props.maxDurationDays));
  const [stopReason, setStopReason] = useState("");
  const [status, setStatus] = useState<{ ok: boolean; msg: string } | null>(null);
  const [pending, startTransition] = useTransition();

  function saveConfig() {
    setStatus(null);
    const capCents = eurInputToCents(capEur);
    if (capCents === null) {
      setStatus({ ok: false, msg: "Importo non valido." });
      return;
    }
    const days = Number(maxDays);
    if (!Number.isInteger(days) || days < 1 || days > 30) {
      setStatus({ ok: false, msg: "Durata deve essere un intero 1..30." });
      return;
    }
    startTransition(async () => {
      const r = await updateAdsOrgConfigAction({
        singleCampaignCapCents: capCents,
        maxDurationDays: days,
      });
      if (r.ok) {
        setStatus({ ok: true, msg: "Configurazione salvata." });
        router.refresh();
      } else {
        setStatus({ ok: false, msg: r.error ?? "Errore salvataggio." });
      }
    });
  }

  function toggleAppLive(next: boolean) {
    setStatus(null);
    if (!next) {
      if (
        !confirm(
          "Riportare l'app Meta in Sviluppo? Da adesso Regia non potra' piu' pubblicare su Facebook (i post sarebbero invisibili al pubblico).",
        )
      )
        return;
    } else {
      if (
        !confirm(
          "Confermi che l'app Meta Regia e' in LIVE mode? Se accendi questo flag ma l'app e' ancora in Sviluppo, i post usciranno invisibili al pubblico.",
        )
      )
        return;
    }
    startTransition(async () => {
      const r = await setMetaAppLiveModeAction({ enabled: next });
      if (r.ok) {
        setStatus({ ok: true, msg: next ? "App impostata come Live." : "App riportata in Sviluppo." });
        router.refresh();
      } else {
        setStatus({ ok: false, msg: r.error ?? "Errore." });
      }
    });
  }

  function toggleStop(next: boolean) {
    setStatus(null);
    if (next) {
      if (!confirm(
        "Attivare STOP globale sponsorizzazioni? Tutte le campagne attive verranno messe in pausa.",
      )) return;
    }
    startTransition(async () => {
      const r = await setAdsGlobalStopAction({
        enabled: next,
        ...(next && stopReason.trim() ? { reason: stopReason.trim() } : {}),
      });
      if (r.ok) {
        setStatus({
          ok: true,
          msg: next ? "STOP globale ATTIVATO." : "STOP globale disattivato.",
        });
        router.refresh();
      } else {
        setStatus({ ok: false, msg: r.error ?? "Errore." });
      }
    });
  }

  return (
    <div className="space-y-6">
      {/* APP MODE in testa — bloccante */}
      <section
        className={`rounded-lg border-2 p-4 ${
          props.metaAppLiveMode
            ? "border-success bg-success/5"
            : "border-danger bg-danger/10"
        }`}
      >
        <div className="flex items-start gap-3">
          <Zap
            className={`mt-0.5 h-5 w-5 ${props.metaAppLiveMode ? "text-success" : "text-danger"}`}
          />
          <div className="flex-1">
            <h2 className="text-sm font-semibold text-text">
              App Meta
              {props.metaAppLiveMode ? (
                <span className="ml-2 inline-flex items-center rounded-full bg-success px-2 py-0.5 text-[10px] font-bold uppercase tracking-widest text-white">
                  LIVE
                </span>
              ) : (
                <span className="ml-2 inline-flex items-center rounded-full bg-danger px-2 py-0.5 text-[10px] font-bold uppercase tracking-widest text-white">
                  SVILUPPO
                </span>
              )}
            </h2>
            <p className="mt-1 text-xs text-text-muted">
              {props.metaAppLiveMode ? (
                <>
                  L&apos;app Meta Regia e&apos; in Live mode: i post pubblicati sono
                  visibili al pubblico come qualunque altro post della Pagina.
                </>
              ) : (
                <>
                  <strong>I post pubblicati da Regia sarebbero invisibili al pubblico</strong>
                  {" "}(solo gli admin dell&apos;app li vedrebbero). Ogni tentativo di publish
                  verra&apos; BLOCCATO fino a quando non confermerai qui che l&apos;app e&apos;
                  passata in Live.
                </>
              )}
            </p>
            <p className="mt-1 text-[11px] text-text-muted/80">
              Procedura di passaggio a Live:{" "}
              <code>docs/meta-app-live-switch.md</code> nel repo.
            </p>
            {props.metaAppLiveModeUpdatedAt && (
              <div className="mt-2 text-[11px] text-text-muted">
                Ultimo cambio stato:{" "}
                {new Date(props.metaAppLiveModeUpdatedAt).toLocaleString("it-IT")}
              </div>
            )}
            <div className="mt-3">
              <button
                type="button"
                onClick={() => toggleAppLive(!props.metaAppLiveMode)}
                disabled={pending}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-bold uppercase tracking-widest disabled:opacity-50 ${
                  props.metaAppLiveMode
                    ? "border border-border bg-surface text-text hover:border-danger/40 hover:text-danger"
                    : "bg-success text-white hover:bg-success/90"
                }`}
              >
                {pending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Zap className="h-3.5 w-3.5" />
                )}
                {props.metaAppLiveMode ? "Riporta in Sviluppo" : "Conferma: app in Live"}
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* STOP GLOBALE (in testa: azione piu' importante) */}
      <section
        className={`rounded-lg border-2 p-4 ${
          props.globalStopEnabled
            ? "border-danger bg-danger/10"
            : "border-border bg-surface-muted/40"
        }`}
      >
        <div className="flex items-start gap-3">
          <PowerOff
            className={`mt-0.5 h-5 w-5 ${props.globalStopEnabled ? "text-danger" : "text-text-muted"}`}
          />
          <div className="flex-1">
            <h2 className="text-sm font-semibold text-text">
              STOP globale sponsorizzazioni
              {props.globalStopEnabled && (
                <span className="ml-2 inline-flex items-center rounded-full bg-danger px-2 py-0.5 text-[10px] font-bold uppercase tracking-widest text-white">
                  ATTIVO
                </span>
              )}
            </h2>
            <p className="mt-1 text-xs text-text-muted">
              Quando attivo: nessuna nuova sponsorizzata parte e tutte le campagne gi&agrave;
              attive vengono messe in pausa su Meta. Azione reversibile (riattivare le campagne
              &egrave; manuale).
            </p>
            {props.globalStopEnabled && (
              <div className="mt-2 rounded-md border border-danger/30 bg-white/60 px-2 py-1.5 text-[11px] text-text dark:bg-black/20">
                <div>
                  Attivato il{" "}
                  <strong>
                    {props.globalStopAt
                      ? new Date(props.globalStopAt).toLocaleString("it-IT")
                      : "?"}
                  </strong>
                </div>
                {props.globalStopReason && (
                  <div className="mt-1 opacity-80">Motivo: {props.globalStopReason}</div>
                )}
              </div>
            )}
            {!props.globalStopEnabled && (
              <input
                type="text"
                value={stopReason}
                onChange={(e) => setStopReason(e.target.value)}
                placeholder="Motivo (opzionale, min 5 caratteri)"
                className="mt-2 w-full rounded-md border border-border bg-bg px-2 py-1.5 text-xs"
                disabled={pending}
              />
            )}
            <div className="mt-3">
              <button
                type="button"
                onClick={() => toggleStop(!props.globalStopEnabled)}
                disabled={pending}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-bold uppercase tracking-widest disabled:opacity-50 ${
                  props.globalStopEnabled
                    ? "bg-danger/10 text-danger hover:bg-danger/20 border border-danger/40"
                    : "bg-danger text-white hover:bg-danger/90"
                }`}
              >
                {pending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <PowerOff className="h-3.5 w-3.5" />
                )}
                {props.globalStopEnabled ? "Disattiva STOP" : "Attiva STOP"}
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* TETTI */}
      <section className="rounded-lg border border-border bg-surface p-4">
        <div className="mb-3 flex items-center gap-2">
          <Shield className="h-4 w-4 text-primary" />
          <h2 className="text-sm font-semibold text-text">Tetti di spesa &middot; durata</h2>
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-text">
              Tetto per singola sponsorizzata (&euro;)
            </span>
            <input
              type="text"
              inputMode="decimal"
              value={capEur}
              onChange={(e) => setCapEur(e.target.value)}
              disabled={pending}
              className="w-full rounded-md border border-border bg-bg px-3 py-2 text-sm"
            />
            <p className="mt-1 text-[10px] text-text-muted">
              Default 150 &euro;. Massimo configurabile 1000 &euro;.
            </p>
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-text">Durata massima (giorni)</span>
            <input
              type="number"
              min={1}
              max={30}
              value={maxDays}
              onChange={(e) => setMaxDays(e.target.value)}
              disabled={pending}
              className="w-full rounded-md border border-border bg-bg px-3 py-2 text-sm"
            />
            <p className="mt-1 text-[10px] text-text-muted">
              Default 14. Massimo 30 giorni per singola campagna.
            </p>
          </label>
        </div>
        <div className="mt-3 flex justify-end">
          <button
            type="button"
            onClick={saveConfig}
            disabled={pending}
            className="inline-flex items-center gap-1.5 rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-white hover:bg-primary-hover disabled:opacity-50"
          >
            {pending ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Check className="h-3.5 w-3.5" />
            )}
            Salva
          </button>
        </div>
      </section>

      {status && (
        <div
          className={`flex items-start gap-2 rounded-md border px-3 py-2 text-xs ${
            status.ok
              ? "border-success/30 bg-success/10 text-success"
              : "border-danger/30 bg-danger/10 text-danger"
          }`}
        >
          {status.ok ? (
            <Check className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          ) : (
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          )}
          <div>{status.msg}</div>
        </div>
      )}
    </div>
  );
}
