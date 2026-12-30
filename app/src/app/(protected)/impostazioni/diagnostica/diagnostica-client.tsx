"use client";

import { useState } from "react";
import { Loader2, Check, X as XIcon, PlayCircle } from "lucide-react";
import {
  testGeminiAction,
  testFalAction,
  testCreatomateAction,
  testStorageAction,
  testPremiumImageModelsAction,
  testImagenEndpointsAction,
  testImagenRealSubmitAction,
} from "./diagnostica-actions";

type TestKey =
  | "gemini"
  | "fal"
  | "fal-premium"
  | "fal-imagen-scan"
  | "fal-imagen-real"
  | "creatomate"
  | "storage";
type TestOutcome = { ok: boolean; message: string } | null;

const TESTS: Array<{
  key: TestKey;
  label: string;
  hint: string;
  action: () => Promise<{ ok: boolean; message: string }>;
  // Blocco AT: se true, questo test fa una chiamata a pagamento. Viene
  // ESCLUSO da "Testa tutto" e il bottone singolo chiede conferma esplicita
  // con il costo stimato.
  paid?: boolean;
  paidConfirmMessage?: string;
}> = [
  {
    key: "gemini",
    label: "Gemini (generazione testi)",
    hint: "Chiamata reale minima (~10 token) con GEMINI_API_KEY, free tier.",
    action: testGeminiAction,
  },
  {
    key: "fal",
    label: "fal.ai (immagini + video)",
    hint: "OPTIONS su /fal-ai/flux/schnell con FAL_KEY. Zero costo.",
    action: testFalAction,
  },
  {
    key: "fal-premium",
    label: "fal.ai · modelli premium FASE 2",
    hint: "Verifica endpoint di Imagen 4 Ultra, Nano Banana 2, FLUX.2 pro. Zero costo.",
    action: testPremiumImageModelsAction,
  },
  {
    key: "fal-imagen-scan",
    label: "fal.ai · scansione endpoint Imagen",
    hint: "Prova tutti gli ID Imagen candidati (fal cambia spesso). Zero costo.",
    action: testImagenEndpointsAction,
  },
  {
    key: "fal-imagen-real",
    label: "fal.ai · Imagen submit REALE (~$0.12)",
    hint: "Submit vero a imagen4/preview/ultra + imagen-4-ultra. Attesa fino 60s per completamento. Costa ~$0.06 per endpoint che gira.",
    action: testImagenRealSubmitAction,
    paid: true,
    paidConfirmMessage:
      "Questo test lancia un submit REALE a fal.ai Imagen 4 Ultra. Costo stimato: ~$0.12 (fino a $0.06 per endpoint che gira). Procedere?",
  },
  {
    key: "creatomate",
    label: "Creatomate (grafiche e video da template)",
    hint: "GET /v2/templates?limit=1. Zero credito.",
    action: testCreatomateAction,
  },
  {
    key: "storage",
    label: "Supabase Storage (bucket content-media)",
    hint: "Upload+delete di 2 byte in content-media. Verifica policy.",
    action: testStorageAction,
  },
  // Rimosso test "Rendering template (satori + resvg)" (Blocco AJ): la
  // pipeline era inaffidabile in serverless (timeout 50s font-loading),
  // la funzione server resta dead code senza caller UI.
];

export function DiagnosticaClient() {
  const [results, setResults] = useState<Record<TestKey, TestOutcome>>({
    gemini: null,
    fal: null,
    "fal-premium": null,
    "fal-imagen-scan": null,
    "fal-imagen-real": null,
    creatomate: null,
    storage: null,
  });
  const [running, setRunning] = useState<Set<TestKey>>(new Set());
  const pending = running.size > 0;

  // Blocco X: rimosso useTransition — l'async callback dentro transition
  // mi lasciava i bottoni disabilitati dopo il timeout del server. Ora
  // uso lo Set `running` come sorgente di verita' del pending-state.
  async function runOne(key: TestKey) {
    const def = TESTS.find((t) => t.key === key);
    if (!def) return;
    setRunning((prev) => new Set(prev).add(key));
    try {
      // Timeout di sicurezza lato client: 50s lascia respiro alla
      // funzione serverless (maxDuration 60s) prima di dichiarare dead.
      const r = await Promise.race([
        def.action(),
        new Promise<{ ok: boolean; message: string }>((_, reject) =>
          setTimeout(
            () =>
              reject(
                new Error(
                  "Test non ha risposto entro 50s. La funzione serverless è andata in timeout. Controlla i log Vercel.",
                ),
              ),
            50_000,
          ),
        ),
      ]);
      setResults((prev) => ({ ...prev, [key]: r }));
    } catch (err) {
      setResults((prev) => ({
        ...prev,
        [key]: {
          ok: false,
          message: err instanceof Error ? err.message : "Errore sconosciuto.",
        },
      }));
    } finally {
      // Sempre: libera il bottone anche se il server ha fatto timeout.
      setRunning((prev) => {
        const next = new Set(prev);
        next.delete(key);
        return next;
      });
    }
  }

  function runAll() {
    // Blocco AT: "Testa tutto" esclude i test a pagamento. Devono essere
    // lanciati uno alla volta dall'Owner con conferma esplicita.
    TESTS.filter((t) => !t.paid).forEach((t) => runOne(t.key));
  }

  function runOneWithConfirm(key: TestKey) {
    const def = TESTS.find((t) => t.key === key);
    if (!def) return;
    if (def.paid) {
      const msg = def.paidConfirmMessage ?? `${def.label} fa una chiamata a pagamento. Procedere?`;
      if (!confirm(msg)) return;
    }
    runOne(key);
  }

  return (
    <div className="space-y-4">
      <div className="flex justify-end">
        <button
          type="button"
          onClick={runAll}
          disabled={pending}
          className="inline-flex items-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-medium text-white hover:bg-primary-hover disabled:opacity-50"
        >
          {pending ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <PlayCircle className="h-4 w-4" />
          )}
          Testa tutto
        </button>
      </div>

      <div className="space-y-2">
        {TESTS.map((t) => {
          const r = results[t.key];
          const isRunning = running.has(t.key);
          return (
            <div
              key={t.key}
              className={`rounded-md border p-3 ${
                t.paid ? "border-amber-400/50 bg-amber-50/40 dark:bg-amber-500/5" : "border-border bg-surface"
              }`}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-medium text-text">{t.label}</span>
                    {t.paid && (
                      <span className="inline-flex items-center rounded-full border border-amber-400/50 bg-amber-100/60 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-widest text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">
                        A PAGAMENTO
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] text-text-muted">{t.hint}</div>
                </div>
                <button
                  type="button"
                  onClick={() => runOneWithConfirm(t.key)}
                  disabled={isRunning}
                  className={`inline-flex shrink-0 items-center gap-1 rounded-md border px-2.5 py-1 text-xs font-medium disabled:opacity-50 ${
                    t.paid
                      ? "border-amber-400/60 bg-amber-100/60 text-amber-900 hover:border-amber-500 dark:bg-amber-500/10 dark:text-amber-200"
                      : "border-border bg-bg hover:border-primary/40"
                  }`}
                >
                  {isRunning ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <PlayCircle className="h-3.5 w-3.5" />
                  )}
                  Testa
                </button>
              </div>

              {r && (
                <div
                  className={`mt-2 flex items-start gap-2 rounded-md px-3 py-2 text-xs ${
                    r.ok
                      ? "border border-success/30 bg-success/10 text-success"
                      : "border border-danger/30 bg-danger/10 text-danger"
                  }`}
                >
                  {r.ok ? (
                    <Check className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  ) : (
                    <XIcon className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  )}
                  <span className="break-words">{r.message}</span>
                </div>
              )}
            </div>
          );
        })}
      </div>

      <p className="text-xs text-text-muted">
        I test fanno chiamate reali ai servizi ma a basso costo (lista modelli, head request,
        upload/delete di pochi byte). Nessun credito AI o Creatomate viene consumato.
      </p>
    </div>
  );
}
