"use client";

// Pannello "Genera video AI" (fal.ai image-to-video).
// Richiede un'immagine allegata alla bozza: la usa come frame iniziale.

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Film, Loader2, X, Check, AlertCircle } from "lucide-react";
import { startFalVideoAction, getFalVideoJobStatusAction } from "@/modules/m04-media/public";

type Props = {
  brandId: string;
  draftId: string;
  hasImage: boolean;
  // Testo della bozza: usato per pre-compilare il prompt animazione con
  // azioni concrete coerenti con il contenuto (richiesta Owner).
  draftText?: string;
  onClose: () => void;
};

type JobStatus = "queued" | "in_progress" | "succeeded" | "failed";

// Modelli video disponibili. Costo stimato / secondo basato sui listini
// fal.ai al 2026-12.
const VIDEO_MODELS = [
  {
    id: "default",
    label: "Economico (attuale, ~$0.10 per 5s)",
    costPerSecondUsd: 0.02,
  },
  {
    id: "kling-2.5-turbo-pro",
    label: "Kling 2.5 Turbo Pro (~$0.07/s)",
    costPerSecondUsd: 0.07,
  },
  {
    id: "kling-3-pro",
    label: "Kling 3 Pro (~$0.22/s, migliore qualità)",
    costPerSecondUsd: 0.22,
  },
] as const;

type ModelId = (typeof VIDEO_MODELS)[number]["id"];

// Pre-compila un prompt animazione CONCRETO dal testo della bozza.
// Prima defaultava a "subtle animation, slow zoom" (povero): ora usa
// un'azione evocata dal contenuto + un movimento di camera.
function suggestPrompt(draftText: string): string {
  const lower = (draftText || "").toLowerCase();
  const actionBit = (() => {
    if (/pizza|forno|impasto|cucina|chef|piatt/.test(lower)) {
      return "il piatto viene impiattato con cura, vapore che sale lentamente";
    }
    if (/caff[eé]|bar|colazione|cappuccino/.test(lower)) {
      return "il caffè viene versato lentamente nella tazzina, schiuma che si forma";
    }
    if (/officina|auto|gomm|meccanic|carburant|pomp/.test(lower)) {
      return "la macchina viene mostrata da angolazioni diverse, dettagli che emergono";
    }
    if (/aperitiv|cocktail|drink|vino|calice/.test(lower)) {
      return "il bicchiere viene mosso delicatamente, bollicine che risalgono";
    }
    return "la scena prende vita con un movimento naturale del soggetto principale";
  })();
  return `${actionBit}, zoom lento in avanti, luce calda cinematografica`;
}

export function FalVideoPanel({ brandId, draftId, hasImage, draftText = "", onClose }: Props) {
  const router = useRouter();
  const [jobId, setJobId] = useState<string | null>(null);
  const [status, setStatus] = useState<JobStatus | null>(null);
  const [outputUrl, setOutputUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [prompt, setPrompt] = useState(suggestPrompt(draftText));
  const [modelId, setModelId] = useState<ModelId>("default");
  const [durationSeconds, setDurationSeconds] = useState<5 | 10>(5);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [pending, startTransition] = useTransition();
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const tickRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    return () => {
      if (pollRef.current) clearInterval(pollRef.current);
      if (tickRef.current) clearInterval(tickRef.current);
    };
  }, []);

  function startPolling(id: string) {
    if (pollRef.current) clearInterval(pollRef.current);
    pollRef.current = setInterval(async () => {
      const r = await getFalVideoJobStatusAction({ jobId: id });
      if (!r.ok) {
        setError(r.error);
        if (pollRef.current) clearInterval(pollRef.current);
        return;
      }
      setStatus(r.status);
      if (r.outputUrl) setOutputUrl(r.outputUrl);
      if (r.status === "succeeded" || r.status === "failed") {
        if (pollRef.current) clearInterval(pollRef.current);
        if (tickRef.current) clearInterval(tickRef.current);
        if (r.status === "failed") {
          setError(r.errorMessage ?? "Render video fallito.");
        } else {
          router.refresh();
        }
      }
    }, 6000);
  }

  function startElapsedTicker(from: number) {
    if (tickRef.current) clearInterval(tickRef.current);
    tickRef.current = setInterval(() => {
      setElapsedSec(Math.floor((Date.now() - from) / 1000));
    }, 1000);
  }

  function submit() {
    setError(null);
    const now = Date.now();
    setStartedAt(now);
    setElapsedSec(0);
    startElapsedTicker(now);
    startTransition(async () => {
      const r = await startFalVideoAction({
        brandId,
        draftId,
        ...(prompt.trim() ? { prompt: prompt.trim() } : {}),
        durationSeconds,
        modelKey: modelId,
      });
      if (!r.ok) {
        setError(r.error);
        if (tickRef.current) clearInterval(tickRef.current);
        return;
      }
      setJobId(r.jobId);
      setStatus("queued");
      startPolling(r.jobId);
    });
  }

  const inProgress = status === "queued" || status === "in_progress";

  const selectedModel = VIDEO_MODELS.find((m) => m.id === modelId) ?? VIDEO_MODELS[0]!;
  const estimatedCost = (selectedModel.costPerSecondUsd * durationSeconds).toFixed(2);

  if (!hasImage) {
    return (
      <div className="rounded-lg border border-warning/40 bg-warning/5 p-4 text-sm">
        <div className="mb-2 flex items-center justify-between">
          <h4 className="flex items-center gap-2 font-semibold text-warning">
            <Film className="h-4 w-4" /> Genera video AI
          </h4>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1 text-text-muted hover:bg-surface"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <p className="text-text-muted">
          Per generare un video serve prima un&apos;immagine allegata alla bozza. Usa &quot;Genera
          con AI&quot;, &quot;Da libreria&quot; o &quot;Crea visual&quot; per averne una, poi torna
          qui.
        </p>
      </div>
    );
  }

  return (
    <div className="rounded-lg border border-primary/40 bg-primary/5 p-4">
      <div className="mb-3 flex items-center justify-between">
        <h4 className="flex items-center gap-2 text-sm font-semibold text-primary">
          <Film className="h-4 w-4" /> Genera video AI (dall&apos;immagine allegata)
        </h4>
        <button
          type="button"
          onClick={onClose}
          disabled={pending}
          className="rounded-md p-1 text-text-muted hover:bg-surface disabled:opacity-50"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="space-y-3">
        <p className="rounded-md border border-border bg-bg px-2.5 py-1.5 text-[10px] text-text-muted">
          Il video eredita le proporzioni dell&apos;immagine allegata. La generazione di solito
          richiede 2-5 minuti: puoi chiudere la pagina, il video sarà disponibile al prossimo
          caricamento della bozza.
        </p>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <label className="block">
            <span className="mb-1 block text-[10px] font-medium uppercase tracking-wide text-text-muted">
              Modello
            </span>
            <select
              value={modelId}
              onChange={(e) => setModelId(e.target.value as ModelId)}
              disabled={pending || !!jobId}
              className="w-full rounded-md border border-border bg-bg px-3 py-2 text-xs disabled:opacity-50"
            >
              {VIDEO_MODELS.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="mb-1 block text-[10px] font-medium uppercase tracking-wide text-text-muted">
              Durata
            </span>
            <select
              value={durationSeconds}
              onChange={(e) => setDurationSeconds(Number(e.target.value) as 5 | 10)}
              disabled={pending || !!jobId}
              className="w-full rounded-md border border-border bg-bg px-3 py-2 text-xs disabled:opacity-50"
            >
              <option value={5}>5 secondi</option>
              <option value={10}>10 secondi</option>
            </select>
          </label>
        </div>

        <label className="block">
          <span className="mb-1 block text-[10px] font-medium uppercase tracking-wide text-text-muted">
            Prompt animazione (precompilato dal contesto della bozza)
          </span>
          <textarea
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            disabled={pending || !!jobId}
            rows={3}
            maxLength={2000}
            placeholder="Es. zoom lento verso destra, luce calda del tramonto, persone che camminano sullo sfondo"
            className="w-full rounded-md border border-border bg-bg px-3 py-2 text-xs"
          />
          <span className="mt-0.5 block text-[10px] text-text-muted/70">
            Il testo italiano viene tradotto automaticamente in inglese prima dell&apos;invio al
            modello.
          </span>
        </label>

        {!jobId && (
          <button
            type="button"
            onClick={submit}
            disabled={pending}
            className="inline-flex items-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-medium text-white hover:bg-primary-hover disabled:opacity-50"
          >
            {pending ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" /> Avvio…
              </>
            ) : (
              <>
                <Film className="h-4 w-4" /> Genera video (~${estimatedCost})
              </>
            )}
          </button>
        )}

        {jobId && (
          <div className="space-y-2 rounded-md border border-border bg-surface p-3 text-xs">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                {inProgress && <Loader2 className="h-4 w-4 animate-spin text-primary" />}
                {status === "succeeded" && <Check className="h-4 w-4 text-success" />}
                {status === "failed" && <AlertCircle className="h-4 w-4 text-danger" />}
                <span className="font-medium">
                  {status === "queued" && "In coda…"}
                  {status === "in_progress" && "In elaborazione (tipicamente 2-5 min)…"}
                  {status === "succeeded" && "Pronto"}
                  {status === "failed" && "Fallito"}
                </span>
              </div>
              {inProgress && startedAt && (
                <span className="text-text-muted">
                  {Math.floor(elapsedSec / 60)}:
                  {(elapsedSec % 60).toString().padStart(2, "0")} trascorsi
                </span>
              )}
            </div>
            {outputUrl && status === "succeeded" && (
              <video src={outputUrl} controls className="w-full max-w-sm rounded-md" />
            )}
          </div>
        )}

        {error && (
          <div className="rounded-md border border-danger/30 bg-danger/10 px-3 py-2 text-xs text-danger">
            {error}
          </div>
        )}
      </div>
    </div>
  );
}
