"use client";

// Pannello "Genera video AI" (fal.ai image-to-video + text-to-video).
// Default consigliato: Kling 3 Pro. Modalita' text-only disponibile.

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  Film,
  Loader2,
  X,
  Check,
  AlertCircle,
  Wand2,
  Image as ImageIcon,
  Type,
} from "lucide-react";
import {
  startFalVideoAction,
  getFalVideoJobStatusAction,
  suggestFalVideoPromptAction,
} from "@/modules/m04-media/public";

type Props = {
  brandId: string;
  draftId: string;
  hasImage: boolean;
  // Se true: la bozza ha un media ALLEGATO ma e' un video, non un'immagine.
  // In questo caso "Dall'immagine allegata" e' disabilitata e il default
  // passa automaticamente a "Da testo".
  attachedIsVideo?: boolean;
  draftText?: string;
  onClose: () => void;
};

type JobStatus = "queued" | "in_progress" | "succeeded" | "failed";

const IMAGE_MODELS = [
  {
    id: "veo-3.1",
    label: "Veo 3.1 con audio (consigliato)",
    costPerSecondUsd: 0.4,
    hasAudio: true,
    fixedDuration: 8,
  },
  {
    id: "kling-3-pro",
    label: "Kling 3 Pro (qualità, senza audio)",
    costPerSecondUsd: 0.22,
    hasAudio: false,
  },
  {
    id: "kling-2.5-turbo-pro",
    label: "Kling 2.5 Turbo Pro",
    costPerSecondUsd: 0.07,
    hasAudio: false,
  },
  {
    id: "default",
    label: "Economico (Kling v2) — per test",
    costPerSecondUsd: 0.02,
    hasAudio: false,
  },
] as const;

type ImageModelId = (typeof IMAGE_MODELS)[number]["id"];

export function FalVideoPanel({
  brandId,
  draftId,
  hasImage,
  attachedIsVideo = false,
  draftText = "",
  onClose,
}: Props) {
  const router = useRouter();
  // Default mode: image se c'e' davvero un'immagine; text altrimenti
  // (incluso il caso in cui l'allegato esiste ma e' un video).
  const [mode, setMode] = useState<"image" | "text">(hasImage ? "image" : "text");
  const [jobId, setJobId] = useState<string | null>(null);
  const [status, setStatus] = useState<JobStatus | null>(null);
  const [outputUrl, setOutputUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [prompt, setPrompt] = useState("");
  // Veo 3.1 con audio come DEFAULT consigliato (sia image che text).
  const [imageModelId, setImageModelId] = useState<ImageModelId>("veo-3.1");
  const [durationSeconds, setDurationSeconds] = useState<5 | 8 | 10>(8);
  const [aspectRatio, setAspectRatio] = useState<"9:16" | "1:1" | "16:9">("9:16");
  // Adatta a 9:16 anche in image-to-video: forza il modello a croppare
  // l'immagine di partenza al formato Reel (rinuncia a parte della foto
  // ma il video eredita 9:16 invece del 3:4 originale).
  const [forceVertical, setForceVertical] = useState(true);
  const [suggesting, setSuggesting] = useState(false);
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

  async function suggestPrompt() {
    setError(null);
    setSuggesting(true);
    try {
      const r = await suggestFalVideoPromptAction({ draftId });
      if (r.ok) setPrompt(r.prompt);
      else setError(r.error);
    } finally {
      setSuggesting(false);
    }
  }

  function submit() {
    setError(null);
    // submit() e' chiamato da onClick: Date.now qui non e' impuro durante
    // il render (false positive react-hooks/purity sulle funzioni nested
    // nel body del componente).
    // eslint-disable-next-line react-hooks/purity
    const now = Date.now();
    setStartedAt(now);
    setElapsedSec(0);
    startElapsedTicker(now);
    // Modello effettivo per text-mode: se l'utente ha scelto Veo e sta in
    // text mode, usa veo-3.1-text; altrimenti kling-3-pro-text come fallback.
    const textModelKey = imageModelId === "veo-3.1" ? "veo-3.1-text" : "kling-3-pro-text";
    const effectiveModelKey = mode === "text" ? textModelKey : imageModelId;
    startTransition(async () => {
      const r = await startFalVideoAction({
        brandId,
        draftId,
        ...(prompt.trim() ? { prompt: prompt.trim() } : {}),
        // Veo: 8s forzato (deriva da effectiveDuration). Kling: picker utente.
        durationSeconds: effectiveDuration,
        modelKey: effectiveModelKey,
        textOnly: mode === "text",
        // Image-to-video: se forceVertical -> aspectRatio 9:16 (Kling/Veo
        // croppa l'immagine). Text-to-video: usa il picker.
        ...(mode === "text"
          ? { aspectRatio }
          : forceVertical
            ? { aspectRatio: "9:16" as const }
            : {}),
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

  const selectedModel = IMAGE_MODELS.find((m) => m.id === imageModelId) ?? IMAGE_MODELS[0]!;
  const isVeoSelected = imageModelId === "veo-3.1";
  // Veo: durata fissa 8s (il modello non accetta duration). Derivata, non
  // state: evita setState in effect e tiene coerente UI + submit.
  const effectiveDuration: 5 | 8 | 10 = isVeoSelected ? 8 : durationSeconds;
  const selectedCostPerSec = selectedModel.costPerSecondUsd;
  const estimatedCost = (selectedCostPerSec * effectiveDuration).toFixed(2);
  const minutesEstimate = isVeoSelected
    ? "~2-4 min"
    : mode === "text"
      ? "~3-5 min"
      : imageModelId === "default"
        ? "~2-4 min"
        : "~3-6 min";

  return (
    <div className="rounded-lg border border-primary/40 bg-primary/5 p-4">
      <div className="mb-3 flex items-center justify-between">
        <h4 className="flex items-center gap-2 text-sm font-semibold text-primary">
          <Film className="h-4 w-4" /> Genera video AI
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
        {/* Mode toggle: image-to-video / text-to-video */}
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setMode("image")}
            disabled={pending || !!jobId || !hasImage}
            className={`flex-1 rounded-md border px-3 py-2 text-xs font-medium ${
              mode === "image"
                ? "border-primary bg-primary/10 text-primary"
                : "border-border bg-bg text-text-muted hover:border-primary/40"
            } disabled:opacity-50`}
          >
            <ImageIcon className="mr-1 inline h-3.5 w-3.5" />
            Dall&apos;immagine allegata
            {attachedIsVideo
              ? " (disabilitata: l'allegato è un video)"
              : !hasImage
                ? " (serve un'immagine)"
                : ""}
          </button>
          <button
            type="button"
            onClick={() => setMode("text")}
            disabled={pending || !!jobId}
            className={`flex-1 rounded-md border px-3 py-2 text-xs font-medium ${
              mode === "text"
                ? "border-primary bg-primary/10 text-primary"
                : "border-border bg-bg text-text-muted hover:border-primary/40"
            } disabled:opacity-50`}
          >
            <Type className="mr-1 inline h-3.5 w-3.5" />
            Da testo ({imageModelId === "veo-3.1" ? "Veo 3.1 con audio" : "Kling 3 Pro"})
          </button>
        </div>

        <p className="rounded-md border border-border bg-bg px-2.5 py-1.5 text-[10px] text-text-muted">
          La generazione richiede tipicamente {minutesEstimate}. Puoi chiudere la pagina:
          continueremo a controllare lo stato, il video verrà salvato quando pronto.
        </p>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {mode === "image" && (
            <label className="block">
              <span className="mb-1 block text-[10px] font-medium uppercase tracking-wide text-text-muted">
                Modello
              </span>
              <select
                value={imageModelId}
                onChange={(e) => setImageModelId(e.target.value as ImageModelId)}
                disabled={pending || !!jobId}
                className="w-full rounded-md border border-border bg-bg px-3 py-2 text-xs disabled:opacity-50"
              >
                {IMAGE_MODELS.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>
            </label>
          )}
          {mode === "text" && (
            <label className="block">
              <span className="mb-1 block text-[10px] font-medium uppercase tracking-wide text-text-muted">
                Formato
              </span>
              <select
                value={aspectRatio}
                onChange={(e) => setAspectRatio(e.target.value as "9:16" | "1:1" | "16:9")}
                disabled={pending || !!jobId}
                className="w-full rounded-md border border-border bg-bg px-3 py-2 text-xs disabled:opacity-50"
              >
                <option value="9:16">Verticale (9:16 - Story/Reel)</option>
                <option value="1:1">Quadrato (1:1 - Post)</option>
                <option value="16:9">Orizzontale (16:9 - YouTube)</option>
              </select>
            </label>
          )}
          <label className="block">
            <span className="mb-1 block text-[10px] font-medium uppercase tracking-wide text-text-muted">
              Durata
            </span>
            <select
              value={effectiveDuration}
              onChange={(e) => setDurationSeconds(Number(e.target.value) as 5 | 8 | 10)}
              disabled={pending || !!jobId || isVeoSelected}
              className="w-full rounded-md border border-border bg-bg px-3 py-2 text-xs disabled:opacity-50"
            >
              {isVeoSelected ? (
                <option value={8}>8 secondi (fisso per Veo)</option>
              ) : (
                <>
                  <option value={5}>5 secondi</option>
                  <option value={10}>10 secondi</option>
                </>
              )}
            </select>
          </label>
        </div>

        {/* Adatta a 9:16: valido solo in image-to-video. In text mode l'aspect
            ratio e' gia' scelto nella select "Formato". */}
        {mode === "image" && (
          <label className="flex items-center gap-2 text-xs text-text">
            <input
              type="checkbox"
              checked={forceVertical}
              onChange={(e) => setForceVertical(e.target.checked)}
              disabled={pending || !!jobId}
            />
            <span>
              Adatta a 9:16 (Reel verticale). Se l&apos;immagine non è 9:16, il modello la croppa
              automaticamente.
            </span>
          </label>
        )}

        <div className="flex items-center justify-between gap-2">
          <span className="text-[10px] font-medium uppercase tracking-wide text-text-muted">
            Prompt animazione
          </span>
          <button
            type="button"
            onClick={suggestPrompt}
            disabled={suggesting || pending || !!jobId}
            className="inline-flex items-center gap-1 rounded-md border border-primary/40 bg-primary/5 px-2 py-0.5 text-[10px] font-medium text-primary hover:bg-primary/10 disabled:opacity-50"
            title="Chiedi a Gemini un prompt coerente col testo della bozza"
          >
            {suggesting ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : (
              <Wand2 className="h-3 w-3" />
            )}
            Suggerisci con AI
          </button>
        </div>
        <textarea
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          disabled={pending || !!jobId}
          rows={3}
          maxLength={2000}
          placeholder={
            mode === "text"
              ? "Es. orbita lenta della camera attorno a una gomma invernale montata su cerchio lucido, neve che cade, luce fredda di dicembre"
              : "Es. zoom lento verso destra, luce calda del tramonto"
          }
          className="w-full rounded-md border border-border bg-bg px-3 py-2 text-xs"
        />
        <p className="text-[10px] text-text-muted/70">
          Il testo italiano viene tradotto automaticamente in inglese prima dell&apos;invio al
          modello. Evita gesti tecnici delle mani con attrezzi: il modello li rende male.
        </p>
        <span className="hidden text-[0]">{draftText.length}</span>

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
                <Film className="h-4 w-4" /> Genera video (~${estimatedCost}
                {selectedModel.hasAudio ? ", audio incluso" : ""})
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
                  {status === "in_progress" && `In elaborazione (${minutesEstimate})…`}
                  {status === "succeeded" && "Pronto"}
                  {status === "failed" && "Fallito"}
                </span>
              </div>
              {inProgress && startedAt && (
                <span className="text-text-muted">
                  {Math.floor(elapsedSec / 60)}:{(elapsedSec % 60).toString().padStart(2, "0")}{" "}
                  trascorsi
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
