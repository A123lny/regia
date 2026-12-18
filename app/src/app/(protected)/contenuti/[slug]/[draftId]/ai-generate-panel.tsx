"use client";

// Pannello "Genera con AI" per il dettaglio bozza.
// Flusso:
//  1) utente conferma/edita il prompt (precompilato lato server) e sceglie formato
//  2) click "Genera anteprime" → server action generateAiPreviews → 2-4 thumbnails
//  3) click su una variante → "Usa questa" → generateAndSaveAiVariant → asset
//     salvato nel bucket e allegato alla bozza. Il pannello si chiude e la pagina
//     si ricarica tramite router.refresh().
//
// Gli errori (kill switch, budget, provider non attivo, timeout, rifiuto) vengono
// dal server in italiano e si mostrano inline nel pannello.

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Sparkles, X, Check } from "lucide-react";
import {
  generateAiPreviews,
  saveAiPreviewAsFinal,
  FAL_SIZE_BY_CHANNEL,
  type AiPreviewItem,
  type DraftChannelHint,
} from "@/modules/m04-media/public";

// Opzioni finitura (FASE 2). Costi aggiornati al listino fal.ai 2026-12.
type FinishKey = "photo" | "graphic" | "standard";
const FINISH_OPTIONS: {
  value: FinishKey;
  label: string;
  hint: string;
  costUsd: number;
  disabled?: boolean;
}[] = [
  {
    value: "standard",
    label: "Standard (FLUX.2 [pro]) — default",
    hint: "Bilanciato, affidabile, pronto per 9:16 1080×1920.",
    costUsd: 0.05,
  },
  {
    value: "graphic",
    label: "Grafica con testo (Nano Banana 2)",
    hint: "Se nel prompt chiedi testo visibile (titoli, slogan, pittogrammi).",
    costUsd: 0.04,
  },
  {
    value: "photo",
    label: "Foto realistica (Imagen 4 Ultra) — in verifica",
    hint: "Temporaneamente disabilitato: endpoint fal in verifica (errore 'Application imagen4 not found').",
    costUsd: 0.06,
    disabled: true,
  },
];

type Props = {
  draftId: string;
  // Prompt iniziale pre-composto server-side (facoltativo: se non passato,
  // la prima chiamata a generateAiPreviews lo calcola da brand + draft).
  initialPrompt?: string;
  onClose: () => void;
};

const CHANNEL_OPTIONS: Array<{ value: DraftChannelHint; label: string }> = [
  { value: "instagram_post", label: FAL_SIZE_BY_CHANNEL.instagram_post.label },
  { value: "instagram_story", label: FAL_SIZE_BY_CHANNEL.instagram_story.label },
  { value: "facebook_link", label: FAL_SIZE_BY_CHANNEL.facebook_link.label },
];

export function AiGeneratePanel({ draftId, initialPrompt, onClose }: Props) {
  const router = useRouter();
  const [channel, setChannel] = useState<DraftChannelHint>("instagram_post");
  const [prompt, setPrompt] = useState(initialPrompt ?? "");
  const [previews, setPreviews] = useState<AiPreviewItem[] | null>(null);
  const [selectedIdx, setSelectedIdx] = useState<number | null>(null);
  const [cost, setCost] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [savingFinal, setSavingFinal] = useState(false);
  // FASE 2: finitura per il "Usa questa". Default: "standard" (FLUX.2 pro).
  // Imagen 4 Ultra temporaneamente disabilitato finche' il suo endpoint fal
  // non è verificato (round del 2026-12-17: errore "Application imagen4
  // not found" in produzione).
  const [finishKey, setFinishKey] = useState<FinishKey>("standard");
  const selectedFinish = FINISH_OPTIONS.find((o) => o.value === finishKey) ?? FINISH_OPTIONS[0]!;
  // Dimensione finale usata (mostrata all'utente per trasparenza).
  const finalSizeLabel =
    channel === "instagram_story"
      ? "1080x1920"
      : channel === "instagram_post"
        ? "1440x1440"
        : channel === "facebook_link"
          ? "1200x628"
          : "1440x1440";

  function runPreviews() {
    setError(null);
    setPreviews(null);
    setSelectedIdx(null);
    startTransition(async () => {
      // Round 2 (FASE 2 fix): previews generate DIRETTAMENTE col modello
      // premium scelto a 1080x1920. Costo piu' alto ma zero drift sul
      // "Usa questa".
      const userText = prompt.trim();
      const r = await generateAiPreviews({
        draftId,
        channel,
        ...(userText && { customPrompt: userText }),
        finishKey,
      });
      if (r.ok) {
        setPreviews(r.items);
        // UX fix (Blocco AN round 3): preseleziona la Variante 1 così
        // "Usa questa" è subito cliccabile; l'utente capisce che ci sono
        // 2 opzioni ma non deve "scoprire" che bisogna cliccare per
        // selezionare.
        setSelectedIdx(r.items.length > 0 ? 0 : null);
        setPrompt(r.prompt);
        setCost(r.costUsd);
      } else {
        setError(r.error);
      }
    });
  }

  function saveSelected() {
    if (selectedIdx === null || !previews) return;
    const selected = previews[selectedIdx];
    if (!selected) return;
    if (!selected.token) {
      setError(
        "Token di sicurezza mancante sulla variante (rigenera le anteprime).",
      );
      return;
    }
    setError(null);
    setSavingFinal(true);
    startTransition(async () => {
      // Round 2 (FASE 2 fix): la preview È GIA' nel formato finale.
      // Salviamola direttamente (zero regenerate = zero drift + zero
      // nuovo addebito fal). Il server verifica l'HMAC token per non
      // accettare URL arbitrarie dal client.
      const r = await saveAiPreviewAsFinal({
        draftId,
        previewUrl: selected.url,
        previewToken: selected.token!,
        finishKey,
        channel,
        prompt: prompt.trim(),
      });
      setSavingFinal(false);
      if (r.ok) {
        onClose();
        router.refresh();
      } else {
        setError(r.error);
      }
    });
  }

  return (
    <div className="rounded-lg border border-primary/40 bg-primary/5 p-4">
      <div className="mb-3 flex items-center justify-between">
        <h4 className="flex items-center gap-2 text-sm font-semibold text-primary">
          <Sparkles className="h-4 w-4" /> Genera con AI (fal.ai)
        </h4>
        <button
          type="button"
          onClick={onClose}
          disabled={pending}
          className="rounded-md p-1 text-text-muted hover:bg-surface disabled:opacity-50"
          aria-label="Chiudi"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="space-y-3">
        <label className="block">
          <span className="mb-1 block text-[10px] font-medium uppercase tracking-wide text-text-muted">
            Formato
          </span>
          <select
            value={channel}
            onChange={(e) => setChannel(e.target.value as DraftChannelHint)}
            disabled={pending}
            className="w-full rounded-md border border-border bg-bg px-3 py-2 text-sm"
          >
            {CHANNEL_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>

        <label className="block">
          <span className="mb-1 block text-[10px] font-medium uppercase tracking-wide text-text-muted">
            Prompt (modificabile prima di rigenerare)
          </span>
          <textarea
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            disabled={pending}
            rows={3}
            placeholder="Scrivi o lascia vuoto: 'Genera anteprime' lo pre-compila dal testo della bozza e dal brand kit."
            maxLength={2000}
            className="w-full rounded-md border border-border bg-bg px-3 py-2 text-xs"
          />
        </label>

        {/* FASE 2: finitura PRIMA della generazione — le anteprime sono
            generate con il modello premium scelto a 1080x1920. "Usa questa"
            salva la miniatura cliccata IDENTICA (zero drift, zero nuovo
            addebito). */}
        <div className="rounded-md border border-primary/20 bg-bg p-3">
          <span className="mb-2 block text-[10px] font-medium uppercase tracking-wide text-text-muted">
            Qualità finale
          </span>
          <div className="space-y-1.5">
            {FINISH_OPTIONS.map((o) => (
              <label
                key={o.value}
                className={`flex items-start gap-2 rounded-md border px-2.5 py-2 text-xs transition-colors ${
                  o.disabled
                    ? "cursor-not-allowed border-border bg-surface-muted/50 opacity-60"
                    : finishKey === o.value
                      ? "cursor-pointer border-primary bg-primary/5"
                      : "cursor-pointer border-border hover:border-primary/40"
                }`}
              >
                <input
                  type="radio"
                  name="finish"
                  value={o.value}
                  checked={finishKey === o.value}
                  onChange={() => setFinishKey(o.value)}
                  disabled={pending || previews !== null || o.disabled}
                  className="mt-0.5 h-3.5 w-3.5"
                />
                <div className="min-w-0 flex-1">
                  <div className="font-medium text-text">{o.label}</div>
                  <div className="text-[11px] text-text-muted">{o.hint}</div>
                </div>
                <span className="shrink-0 text-[11px] font-medium text-text-muted">
                  ${o.costUsd.toFixed(2)}×2
                </span>
              </label>
            ))}
          </div>
          <p className="mt-2 text-[10px] text-text-muted">
            Le 2 anteprime vengono generate con <strong>{selectedFinish.label}</strong>.
            Richiediamo <span className="font-medium">{finalSizeLabel}</span>, ma alcuni
            modelli (es. Nano Banana 2, FLUX.2 pro) ritornano risoluzioni standard più
            piccole (es. 768×1376 per 9:16): &quot;Usa questa&quot; salva comunque la
            miniatura così com&apos;è, senza drift ma senza upscale.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={runPreviews}
            disabled={pending}
            className="inline-flex items-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-medium text-white hover:bg-primary-hover disabled:opacity-50"
          >
            {pending && !savingFinal ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" /> Genero anteprime…
              </>
            ) : (
              <>
                <Sparkles className="h-4 w-4" /> Genera 2 anteprime (~
                ${(selectedFinish.costUsd * 2).toFixed(2)})
              </>
            )}
          </button>
          {cost !== null && (
            <span className="text-xs text-text-muted">Ultima spesa: ${cost.toFixed(4)}</span>
          )}
        </div>

        {error && (
          <div
            role="alert"
            className="rounded-md border border-danger/30 bg-danger/10 px-3 py-2 text-xs text-danger"
          >
            {error}
          </div>
        )}

        {previews && previews.length > 0 && (
          <div className="space-y-2">
            <p className="text-xs font-medium text-primary">
              {selectedIdx !== null
                ? `Variante ${selectedIdx + 1} selezionata. Clicca "Usa questa" o scegli un'altra variante.`
                : `Clicca una variante per sceglierla, poi "Usa questa".`}
            </p>
            <div className="grid grid-cols-2 gap-2">
              {previews.map((p, i) => (
                <button
                  key={p.url}
                  type="button"
                  onClick={() => setSelectedIdx(i)}
                  disabled={pending}
                  className={`relative overflow-hidden rounded-md border-4 transition-all disabled:opacity-50 ${
                    selectedIdx === i
                      ? "border-primary shadow-lg ring-4 ring-primary/30"
                      : "border-border hover:border-primary/60"
                  }`}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={p.url}
                    alt={`Variante ${i + 1}`}
                    className="aspect-square w-full object-cover"
                  />
                  {/* Badge numero variante sempre visibile */}
                  <span
                    className={`absolute left-1 top-1 rounded-full px-2 py-0.5 text-[11px] font-bold ${
                      selectedIdx === i
                        ? "bg-primary text-white"
                        : "bg-white/90 text-text"
                    }`}
                  >
                    Variante {i + 1}
                  </span>
                  {selectedIdx === i && (
                    <div className="absolute inset-0 flex items-center justify-center bg-primary/30">
                      <Check className="h-10 w-10 text-white drop-shadow-lg" />
                    </div>
                  )}
                </button>
              ))}
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={saveSelected}
                disabled={selectedIdx === null || pending}
                className="inline-flex items-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-medium text-white hover:bg-primary-hover disabled:opacity-50"
              >
                {savingFinal ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" /> Salvo in libreria…
                  </>
                ) : (
                  <>
                    <Check className="h-4 w-4" /> Usa questa (nessun nuovo addebito)
                  </>
                )}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
