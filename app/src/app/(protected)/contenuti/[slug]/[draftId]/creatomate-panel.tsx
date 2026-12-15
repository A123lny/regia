"use client";

// Pannello "Crea visual" (Creatomate) nel dettaglio bozza.
// Funziona ANCHE SENZA template preregistrati: offre 3 default inline
// (post quadrato, story/reel video, locandina A4) composti dal brand kit +
// bozza. Se il brand ha template Creatomate registrati nella sezione
// marchio, compaiono in lista come alternativa.
//
// Flusso:
//  1) scelgo un formato (default inline) o un template registrato
//  2) il prompt è già precompilato da titolo + testo bozza
//  3) click "Avvia render" → POST /api/creatomate/renders → riga queued
//  4) polling ogni 5s su /api/creatomate/renders/:id finché succeeded/failed
//  5) quando succeeded, la bozza riceve l'asset allegato: router.refresh()

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Clapperboard, Loader2, Check, X, AlertCircle, Wand2 } from "lucide-react";
import type { BrandCreatomateTemplate, DefaultVariant } from "@/modules/m15-creatomate/public";
import { DEFAULT_VARIANT_LABELS, REEL_MUSIC_PRESETS } from "@/modules/m15-creatomate/public";
import { splitDraftText, extractVisualTitlesAction } from "@/modules/m15-creatomate/public";

type DraftContext = {
  themeInput: string;
  generatedText: string;
};

type LibraryAsset = {
  id: string;
  signedUrl: string;
  contentType: string;
  caption: string;
};

type Props = {
  brandId: string;
  draftId: string;
  templates: BrandCreatomateTemplate[];
  draftContext: DraftContext;
  // Libreria media per il variant reel_15s_multi (passati dal parent).
  libraryAssets?: LibraryAsset[];
  // Info brand kit per warning "logo/contatti mancanti" sullo Spot premium.
  brandMeta?: {
    logoUrl: string | null;
    address: string | null;
    phone: string | null;
  };
  onClose: () => void;
};

type RenderStatus = "queued" | "planned" | "rendering" | "succeeded" | "failed" | "cancelled";

// L'utente può scegliere fra "default:<variant>" (template inline generato
// da noi) o "custom:<templateId>" (template registrato dal pannello
// Creatomate). Il value del select codifica entrambi.
type SelectedKind =
  { kind: "default"; variant: DefaultVariant } | { kind: "custom"; templateId: string };

function parseSelected(value: string): SelectedKind | null {
  if (value.startsWith("default:")) {
    const v = value.slice(8) as DefaultVariant;
    if (
      v === "square_post" ||
      v === "story_reel" ||
      v === "poster_a4" ||
      v === "reel_15s_multi" ||
      v === "spot_15s_premium"
    ) {
      return { kind: "default", variant: v };
    }
  }
  if (value.startsWith("custom:")) {
    return { kind: "custom", templateId: value.slice(7) };
  }
  return null;
}

export function CreatomatePanel({
  brandId,
  draftId,
  templates,
  draftContext,
  libraryAssets = [],
  brandMeta,
  onClose,
}: Props) {
  const router = useRouter();
  // Pre-fill valori dal testo bozza
  const { shortTitle, longBody } = splitDraftText(
    draftContext.generatedText,
    draftContext.themeInput,
  );
  const [title, setTitle] = useState(shortTitle);
  const [body, setBody] = useState(longBody);
  const [ctaText, setCtaText] = useState("Scopri di più");
  const [priceOrOffer, setPriceOrOffer] = useState("");
  const [selected, setSelected] = useState<string>("default:square_post");
  // Reel multi-clip: assetId selezionati (max 4), musica, sottotitoli.
  const [selectedClipIds, setSelectedClipIds] = useState<string[]>([]);
  const [musicKey, setMusicKey] = useState<string>("none");
  const [enableSubtitles, setEnableSubtitles] = useState(false);
  const [status, setStatus] = useState<RenderStatus | null>(null);
  const [renderId, setRenderId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [outputUrl, setOutputUrl] = useState<string | null>(null);
  const [extracting, setExtracting] = useState(false);
  const [pending, startTransition] = useTransition();
  const pollTimer = useRef<ReturnType<typeof setInterval> | null>(null);

  async function handleExtractTitles() {
    setExtracting(true);
    setError(null);
    try {
      const r = await extractVisualTitlesAction({ draftId });
      if (!r.ok) {
        setError(r.error);
        return;
      }
      setTitle(r.title);
      setBody(r.subtitle);
      setCtaText(r.cta);
    } finally {
      setExtracting(false);
    }
  }

  useEffect(() => {
    return () => {
      if (pollTimer.current) clearInterval(pollTimer.current);
    };
  }, []);

  function startPolling(id: string) {
    if (pollTimer.current) clearInterval(pollTimer.current);
    pollTimer.current = setInterval(async () => {
      try {
        const res = await fetch(`/api/creatomate/renders/${id}`, { cache: "no-store" });
        const data = (await res.json()) as {
          ok: boolean;
          status?: RenderStatus;
          outputUrl?: string | null;
          error?: string;
          errorMessage?: string | null;
        };
        if (!data.ok) {
          setError(data.error ?? "Errore nel polling");
          if (pollTimer.current) clearInterval(pollTimer.current);
          return;
        }
        if (data.status) {
          setStatus(data.status);
          if (data.outputUrl) setOutputUrl(data.outputUrl);
        }
        if (
          data.status === "succeeded" ||
          data.status === "failed" ||
          data.status === "cancelled"
        ) {
          if (pollTimer.current) clearInterval(pollTimer.current);
          if (data.status === "failed") {
            setError(data.errorMessage ?? "Render fallito.");
          } else if (data.status === "succeeded") {
            router.refresh();
          }
        }
      } catch (e) {
        console.error("[creatomate panel] polling", e);
      }
    }, 5000);
  }

  function submit() {
    setError(null);
    const parsed = parseSelected(selected);
    if (!parsed) {
      setError("Scegli un formato.");
      return;
    }
    startTransition(async () => {
      try {
        let endpoint = "/api/creatomate/renders";
        let payload: Record<string, unknown>;
        if (parsed.kind === "default") {
          endpoint = "/api/creatomate/renders/default";
          if (parsed.variant === "reel_15s_multi" && selectedClipIds.length < 2) {
            setError("Seleziona almeno 2 media dalla Libreria per il Reel 15s multi-clip.");
            return;
          }
          if (parsed.variant === "spot_15s_premium" && selectedClipIds.length < 1) {
            setError("Seleziona almeno 1 media dalla Libreria per lo Spot 15s premium.");
            return;
          }
          const isMultiClip =
            parsed.variant === "reel_15s_multi" || parsed.variant === "spot_15s_premium";
          payload = {
            brandId,
            draftId,
            variant: parsed.variant,
            shortTitle: title.trim(),
            body: body.trim(),
            ctaText: ctaText.trim() || undefined,
            ...(isMultiClip && {
              clipAssetIds: selectedClipIds,
              // Il server risolve musicKey -> URL trusted (anti-SSRF).
              musicKey,
              enableSubtitles,
              ...(priceOrOffer.trim() && { priceOrOffer: priceOrOffer.trim() }),
            }),
          };
        } else {
          payload = {
            brandId,
            draftId,
            templateId: parsed.templateId,
            modifications: {
              title: title.trim(),
              body: body.trim(),
              cta: ctaText.trim(),
            },
            quality: "final",
          };
        }
        const res = await fetch(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        const data = (await res.json()) as {
          ok: boolean;
          renderId?: string;
          externalId?: string;
          status?: string;
          error?: string;
        };
        if (!data.ok || !data.renderId) {
          setError(data.error ?? "Impossibile avviare il render.");
          return;
        }
        setRenderId(data.renderId);
        setStatus((data.status as RenderStatus) ?? "queued");
        startPolling(data.renderId);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Errore di rete.");
      }
    });
  }

  const inProgress =
    status && status !== "succeeded" && status !== "failed" && status !== "cancelled";
  const isFinished =
    status === "succeeded" || status === "failed" || status === "cancelled";

  function resetForNewRender() {
    if (pollTimer.current) clearInterval(pollTimer.current);
    setRenderId(null);
    setStatus(null);
    setOutputUrl(null);
    setError(null);
    // Title/body/cta mantenuti: utente puo' cambiare solo quello che serve.
  }

  return (
    <div className="rounded-lg border border-primary/40 bg-primary/5 p-4">
      <div className="mb-3 flex items-center justify-between">
        <h4 className="flex items-center gap-2 text-sm font-semibold text-primary">
          <Clapperboard className="h-4 w-4" /> Crea visual (Creatomate)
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
            value={selected}
            onChange={(e) => setSelected(e.target.value)}
            disabled={pending || !!renderId}
            className="w-full rounded-md border border-border bg-bg px-3 py-2 text-sm"
          >
            <optgroup label="Default (nessuna configurazione)">
              <option value="default:square_post">
                {DEFAULT_VARIANT_LABELS.square_post} · ~1 credito
              </option>
              <option value="default:story_reel">
                {DEFAULT_VARIANT_LABELS.story_reel} · ~3 crediti
              </option>
              <option value="default:poster_a4">
                {DEFAULT_VARIANT_LABELS.poster_a4} · ~1 credito
              </option>
              <option value="default:reel_15s_multi">
                {DEFAULT_VARIANT_LABELS.reel_15s_multi} · ~6 crediti
              </option>
              <option value="default:spot_15s_premium">
                {DEFAULT_VARIANT_LABELS.spot_15s_premium} · ~6 crediti
              </option>
            </optgroup>
            {templates.length > 0 && (
              <optgroup label="Template del marchio">
                {templates.map((t) => (
                  <option key={t.id} value={`custom:${t.templateId}`}>
                    {t.label}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
          {templates.length === 0 && (
            <p className="mt-1 text-[11px] text-text-muted">
              Puoi anche aggiungere template personalizzati in{" "}
              <strong>Marchio → Template Creatomate</strong>.
            </p>
          )}
        </label>

        {/* Pannello extra per Reel 15s multi-clip e Spot 15s premium:
            media picker dalla Libreria + musica + sottotitoli + prezzo/offerta.
            (Entrambi condividono l'input picker ma hanno titolo/sottotitolo
            diversi + warning brand kit per lo Spot.) */}
        {(selected === "default:reel_15s_multi" || selected === "default:spot_15s_premium") && (
          <div className="rounded-md border border-primary/30 bg-primary/5 p-3 text-xs">
            <div className="mb-2 font-medium text-primary">
              {selected === "default:spot_15s_premium"
                ? "Spot 15s premium"
                : "Reel 15s multi-clip"}
            </div>
            <p className="mb-2 text-text-muted">
              {selected === "default:spot_15s_premium"
                ? "Seleziona 1-4 media dalla Libreria. 4 scene (hook 2s, offerta 7s, dettaglio 3s, chiusura 3s) con titolo animato, badge prezzo, logo/brand name e CTA grande. Nome brand, logo, indirizzo e telefono presi dal Brand kit."
                : "Seleziona 2-4 media dalla Libreria del marchio. 3 clip da 5s con transizioni morbide + Ken Burns sulle foto + logo brand finale."}
            </p>
            {/* Warning per Spot: brand kit incompleto. */}
            {selected === "default:spot_15s_premium" && brandMeta && (
              <>
                {(!brandMeta.logoUrl || (!brandMeta.address && !brandMeta.phone)) && (
                  <div className="mb-2 rounded-md border border-amber-400/50 bg-amber-50 px-2.5 py-2 text-[11px] text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">
                    <div className="font-medium">Brand kit incompleto</div>
                    <ul className="mt-0.5 list-inside list-disc">
                      {!brandMeta.logoUrl && (
                        <li>
                          Logo mancante: la chiusura userà il nome marchio
                          in grande (fallback).
                        </li>
                      )}
                      {!brandMeta.address && !brandMeta.phone && (
                        <li>
                          Indirizzo e telefono mancanti: la riga contatti non apparirà.
                          Compila in <strong>Marchi → modifica</strong>.
                        </li>
                      )}
                      {brandMeta.address && !brandMeta.phone && (
                        <li>Telefono mancante: verrà mostrato solo l&apos;indirizzo.</li>
                      )}
                      {!brandMeta.address && brandMeta.phone && (
                        <li>Indirizzo mancante: verrà mostrato solo il telefono.</li>
                      )}
                    </ul>
                  </div>
                )}
              </>
            )}
            {libraryAssets.length === 0 ? (
              <div className="rounded-md bg-surface-muted p-2 text-text-muted">
                Nessun media nella Libreria del marchio. Carica immagini o video in Marchio →
                Media per abilitare il Reel multi-clip.
              </div>
            ) : (
              <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-4">
                {libraryAssets.slice(0, 24).map((a) => {
                  const picked = selectedClipIds.indexOf(a.id);
                  const isVideo = a.contentType.startsWith("video/");
                  return (
                    <button
                      type="button"
                      key={a.id}
                      disabled={pending || !!renderId}
                      onClick={() => {
                        if (picked >= 0) {
                          setSelectedClipIds((prev) => prev.filter((id) => id !== a.id));
                        } else if (selectedClipIds.length < 4) {
                          setSelectedClipIds((prev) => [...prev, a.id]);
                        }
                      }}
                      className={`relative overflow-hidden rounded-md border-2 ${
                        picked >= 0 ? "border-primary" : "border-border"
                      } hover:border-primary/60 disabled:opacity-50`}
                      title={a.caption}
                    >
                      {isVideo ? (
                        <video
                          src={a.signedUrl}
                          muted
                          playsInline
                          preload="metadata"
                          className="h-16 w-full object-cover"
                        />
                      ) : (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={a.signedUrl}
                          alt={a.caption}
                          className="h-16 w-full object-cover"
                        />
                      )}
                      {picked >= 0 && (
                        <span className="absolute top-0.5 right-0.5 rounded-full bg-primary px-1.5 py-0.5 text-[9px] font-bold text-white">
                          {picked + 1}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
            <div className="mt-2 text-[11px] text-text-muted">
              Selezionati: {selectedClipIds.length}/4
              {selected === "default:spot_15s_premium"
                ? selectedClipIds.length < 1
                  ? " (minimo 1)"
                  : ""
                : selectedClipIds.length < 2
                  ? " (minimo 2)"
                  : ""}
            </div>
            <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
              <label className="block">
                <span className="mb-1 block text-[10px] font-medium uppercase tracking-wide text-text-muted">
                  Prezzo / offerta (clip 2)
                </span>
                <input
                  type="text"
                  value={priceOrOffer}
                  onChange={(e) => setPriceOrOffer(e.target.value)}
                  disabled={pending || !!renderId}
                  maxLength={40}
                  placeholder="Es. 50 €"
                  className="w-full rounded-md border border-border bg-bg px-3 py-2 text-xs"
                />
              </label>
              <label className="block">
                <span className="mb-1 block text-[10px] font-medium uppercase tracking-wide text-text-muted">
                  Musica di sottofondo
                </span>
                <select
                  value={musicKey}
                  onChange={(e) => setMusicKey(e.target.value)}
                  disabled={pending || !!renderId}
                  className="w-full rounded-md border border-border bg-bg px-3 py-2 text-xs"
                >
                  {REEL_MUSIC_PRESETS.map((p) => {
                    const hasUrl = p.id === "none" || !!p.url;
                    return (
                      <option key={p.id} value={p.id} disabled={!hasUrl}>
                        {p.label}
                        {!hasUrl && " — non configurata"}
                      </option>
                    );
                  })}
                </select>
                {REEL_MUSIC_PRESETS.filter((p) => p.id !== "none" && !p.url).length > 0 && (
                  <p className="mt-1 text-[10px] text-text-muted">
                    Per abilitare le tracce, l&apos;Owner carica 3 mp3 royalty-free (es.
                    pixabay.com/music) nel bucket Supabase{" "}
                    <code>content-media/public/music/</code> e imposta{" "}
                    <code>NEXT_PUBLIC_REEL_MUSIC_UPBEAT</code>, <code>_CINEMATIC</code>,{" "}
                    <code>_CORPORATE</code> nelle env Vercel con le URL firmate.
                  </p>
                )}
              </label>
            </div>
            <label className="mt-2 flex items-center gap-2">
              <input
                type="checkbox"
                checked={enableSubtitles}
                onChange={(e) => setEnableSubtitles(e.target.checked)}
                disabled={pending || !!renderId}
              />
              <span>Sottotitoli dal testo della bozza</span>
            </label>
          </div>
        )}

        <div className="flex items-center justify-between">
          <span className="text-[10px] font-medium uppercase tracking-wide text-text-muted">
            Titolo e sottotitolo
          </span>
          <button
            type="button"
            onClick={handleExtractTitles}
            disabled={pending || !!renderId || extracting}
            className="inline-flex items-center gap-1 rounded-md border border-primary/40 bg-primary/5 px-2 py-0.5 text-[10px] font-medium text-primary hover:bg-primary/10 disabled:opacity-50"
            title="Chiedi a Gemini un titolo breve + sottotitolo"
          >
            {extracting ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : (
              <Wand2 className="h-3 w-3" />
            )}
            Suggerisci con AI
          </button>
        </div>
        <label className="block">
          <span className="mb-1 block text-[10px] font-medium uppercase tracking-wide text-text-muted">
            Titolo (visibile grande — max 6 parole)
          </span>
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            disabled={pending || !!renderId}
            maxLength={120}
            className="w-full rounded-md border border-border bg-bg px-3 py-2 text-sm"
          />
        </label>

        <label className="block">
          <span className="mb-1 block text-[10px] font-medium uppercase tracking-wide text-text-muted">
            Testo
          </span>
          <textarea
            value={body}
            onChange={(e) => setBody(e.target.value)}
            disabled={pending || !!renderId}
            rows={3}
            maxLength={400}
            className="w-full rounded-md border border-border bg-bg px-3 py-2 text-sm"
          />
        </label>

        <label className="block">
          <span className="mb-1 block text-[10px] font-medium uppercase tracking-wide text-text-muted">
            Call to action (per story/reel)
          </span>
          <input
            type="text"
            value={ctaText}
            onChange={(e) => setCtaText(e.target.value)}
            disabled={pending || !!renderId}
            maxLength={40}
            className="w-full rounded-md border border-border bg-bg px-3 py-2 text-sm"
          />
        </label>

        {!renderId && (
          <button
            type="button"
            onClick={submit}
            disabled={pending || !title.trim()}
            className="inline-flex items-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-medium text-white hover:bg-primary-hover disabled:opacity-50"
          >
            {pending ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" /> Avvio…
              </>
            ) : (
              <>
                <Clapperboard className="h-4 w-4" /> Avvia render
              </>
            )}
          </button>
        )}

        {renderId && (
          <div className="space-y-2 rounded-md border border-border bg-surface p-3 text-xs">
            <div className="flex items-center gap-2">
              {inProgress && <Loader2 className="h-4 w-4 animate-spin text-primary" />}
              {status === "succeeded" && <Check className="h-4 w-4 text-success" />}
              {status === "failed" && <AlertCircle className="h-4 w-4 text-danger" />}
              <span className="font-medium">
                {status === "queued" && "In coda…"}
                {status === "planned" && "In pianificazione…"}
                {status === "rendering" && "In lavorazione…"}
                {status === "succeeded" && "Completato"}
                {status === "failed" && "Render fallito"}
                {status === "cancelled" && "Annullato"}
              </span>
            </div>
            {outputUrl && status === "succeeded" && (
              <div className="space-y-2">
                {outputUrl.endsWith(".mp4") ? (
                  <video src={outputUrl} controls className="w-full max-w-sm rounded-md" />
                ) : (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={outputUrl} alt="render" className="w-full max-w-sm rounded-md" />
                )}
                <a
                  href={outputUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-primary hover:underline"
                >
                  Apri output
                </a>
              </div>
            )}
            {isFinished && (
              <button
                type="button"
                onClick={resetForNewRender}
                className="mt-2 inline-flex items-center gap-1 rounded-md border border-primary/40 bg-primary/5 px-2.5 py-1 text-xs font-medium text-primary hover:bg-primary/10"
              >
                <Clapperboard className="h-3 w-3" /> Nuovo render
              </button>
            )}
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="rounded-md border border-danger/30 bg-danger/10 px-3 py-2 text-xs text-danger"
          >
            {error}
          </div>
        )}
      </div>
    </div>
  );
}
