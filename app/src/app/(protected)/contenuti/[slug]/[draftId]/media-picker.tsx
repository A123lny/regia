"use client";

// Selettore immagine per un draft ( +).
// Due modalita: libreria esistente o generazione da template.
// Modal per libreria + modal per template picker + form campi template.

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  ImageIcon,
  X,
  Check,
  Loader2,
  Sparkles,
  LayoutTemplate,
  Download,
  Wand2,
  Wand,
  Clapperboard,
  Film,
} from "lucide-react";
import type { MediaAsset, TemplateDefinition } from "@/modules/m04-media/public";
import {
  attachMediaAssetToDraft,
  detachMediaAssetFromDraft,
  generateFromTemplate,
  suggestTemplateForDraft,
  autofillTemplateFields,
} from "@/modules/m04-media/public";
import { extractVisualTitlesAction } from "@/modules/m15-creatomate/public";
import type { BrandCreatomateTemplate } from "@/modules/m15-creatomate/public";
import { AiGeneratePanel } from "./ai-generate-panel";
import { CreatomatePanel } from "./creatomate-panel";
import { FalVideoPanel } from "./fal-video-panel";

type DraftContext = {
  topicLabel: string | null;
  generatedText: string;
  themeInput?: string;
};

type Props = {
  draftId: string;
  brandSlug: string;
  brandId: string;
  currentAsset: MediaAsset | null;
  availableAssets: MediaAsset[];
  availableTemplates: TemplateDefinition[];
  creatomateTemplates: BrandCreatomateTemplate[];
  /** draft context per suggest + autofill template (opzionale per retro-compat). */
  draftContext?: DraftContext;
};

type PickerMode = "library" | "template" | "ai" | "creatomate" | "video";

export function DraftMediaPicker({
  draftId,
  brandSlug,
  brandId,
  currentAsset,
  availableAssets,
  availableTemplates,
  creatomateTemplates,
  draftContext,
}: Props) {
  const router = useRouter();
  const [pickerOpen, setPickerOpen] = useState<PickerMode | null>(null);
  const [selectedTemplate, setSelectedTemplate] = useState<TemplateDefinition | null>(null);
  const [templateFields, setTemplateFields] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, startTransition] = useTransition();

  //: template suggerito deterministicamente dal topic del draft.
  const suggestedTemplate = draftContext
    ? suggestTemplateForDraft(draftContext, availableTemplates)
    : null;

  // Nota: la pulizia dell'errore avviene già nei vari handle*() (attach,
  // detach, pickerOpen change, template generate). Non serve un effect di
  // sincronizzazione su currentAsset.id - sarebbe un re-render cascata.

  // Precompila i campi del template.
  // 1) deterministico via autofillTemplateFields (sempre, per non bloccarsi
  //    se Gemini fallisce/budget esaurito);
  // 2) se draftId e' valido, chiede a Gemini titolo breve + sottotitolo
  //    frase completa e li sovrascrive sui campi title/headline/description
  //    cosi' l'utente non vede piu' testi troncati tipo "Hai in programma
  //    qualche giro questo…".
  async function handleAutofillFromDraft(tplArg?: TemplateDefinition) {
    const tpl = tplArg ?? selectedTemplate;
    if (!tpl || !draftContext) return;
    // Strategia: i campi "AI" (title/headline/body/cta…) restano VUOTI
    // finche' Gemini non risponde. Cosi' l'utente non vede mai la
    // prima-frase-troncata ("Hai in programma qualche giro questo…")
    // nel frattempo. Solo i campi NON-AI (es. price) vengono pre-filled
    // deterministicamente subito.
    // Se la call AI fallisce, cadiamo SU deterministic per non lasciare
    // i campi vuoti del tutto.
    // Tutti i campi che l'AI riempie: non solo title/body/cta, ma anche
    // service/name (template "Servizio in evidenza" ha un "service" field).
    // Senza questo, service/name ricevevano SOLO il deterministic
    // "Hai in programma qualche" troncato.
    const AI_TITLE_KEYS = ["title", "headline", "tip", "service", "name", "role"];
    const AI_BODY_KEYS = ["description", "details", "body", "subtitle", "quote"];
    const AI_CTA_KEYS = ["cta", "button"];
    const AI_KEYS = new Set([...AI_TITLE_KEYS, ...AI_BODY_KEYS, ...AI_CTA_KEYS]);
    const deterministic = autofillTemplateFields(draftContext, tpl);
    const initial: Record<string, string> = {};
    for (const [k, v] of Object.entries(deterministic)) {
      initial[k] = AI_KEYS.has(k) ? "" : v;
    }
    setTemplateFields(initial);
    try {
      const r = await extractVisualTitlesAction({ draftId });
      if (!r.ok) {
        // Fallback deterministico se Gemini fallisce (budget, rete, timeout).
        setTemplateFields(deterministic);
        return;
      }
      setTemplateFields((prev) => {
        const next = { ...prev };
        for (const k of AI_TITLE_KEYS) if (k in next) next[k] = r.title;
        for (const k of AI_BODY_KEYS) if (k in next) next[k] = r.subtitle;
        for (const k of AI_CTA_KEYS) if (k in next) next[k] = r.cta;
        return next;
      });
    } catch {
      setTemplateFields(deterministic);
    }
  }

  function handleAttach(assetId: string) {
    setError(null);
    startTransition(async () => {
      try {
        await attachMediaAssetToDraft(draftId, assetId, brandSlug);
        setPickerOpen(null);
        router.refresh();
      } catch (e) {
        setError(e instanceof Error ? e.message : "Errore");
      }
    });
  }

  function handleTemplatePick(t: TemplateDefinition) {
    setSelectedTemplate(t);
    const init: Record<string, string> = {};
    for (const f of t.fields) init[f.key] = "";
    setTemplateFields(init);
  }

  function handleGenerateTemplate(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedTemplate) return;
    setError(null);
    startTransition(async () => {
      try {
        // Timeout di sicurezza lato client (45s, piu' lungo del timeout
        // totale server di 30s + maxDuration pagina di 60s): se il server
        // non risponde entro il suo deadline interno lato UI mostriamo un
        // errore invece di un hang.
        const r = await Promise.race([
          generateFromTemplate({
            draftId,
            brandSlug,
            templateId: selectedTemplate.id,
            fields: templateFields,
          }),
          new Promise<never>((_, reject) =>
            setTimeout(
              () =>
                reject(
                  new Error(
                    "Generazione template troppo lenta (oltre 45s). " +
                      "La funzione serverless probabilmente non è riuscita a caricare i font. " +
                      "Prova a ricaricare la pagina; se persiste, controlla i log Vercel.",
                  ),
                ),
              45_000,
            ),
          ),
        ]);
        if (!r.ok) {
          setError(r.error);
          return;
        }
        // Chiudi il pannello + reset: l'utente vede subito l'immagine
        // generata, puo' riaprire "Da template" per un altro render.
        setPickerOpen(null);
        setSelectedTemplate(null);
        setTemplateFields({});
        router.refresh();
      } catch (e) {
        // Rete di sicurezza: se qualcosa esplode comunque, cattura.
        setError(e instanceof Error ? e.message : "Errore nella generazione.");
      }
    });
  }

  function handleDetach() {
    if (!confirm("Staccare l'immagine dal contenuto?")) return;
    setError(null);
    startTransition(async () => {
      try {
        await detachMediaAssetFromDraft(draftId, brandSlug);
        router.refresh();
      } catch (e) {
        setError(e instanceof Error ? e.message : "Errore");
      }
    });
  }

  return (
    <div className="rounded-lg border border-border bg-surface p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-medium text-text">
          {currentAsset ? "Immagine allegata" : "Allega un'immagine"}
        </h3>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setPickerOpen("library")}
            disabled={busy}
            className="inline-flex items-center gap-1 rounded-md border border-border bg-surface px-2.5 py-1 text-xs font-medium text-text hover:border-primary/40 disabled:opacity-50"
          >
            <ImageIcon className="h-3.5 w-3.5" />
            {currentAsset ? "Sostituisci" : "Da libreria"}
          </button>
          {/* "Da template" rimosso (Blocco AI/FASE 3): la pipeline satori+resvg
              aveva timeout cronici in serverless per il caricamento font.
              Le stesse esigenze ora sono coperte da "Crea visual" (Creatomate,
              con composizioni piu' ricche) e "Genera con AI" (fal). Se serve
              reinstaurare, riattiva il bottone qui sotto. Il codice server
              (generateFromTemplate, renderTemplateToPng) resta per /impostazioni
              → Diagnostica dove viene usato come health-check. */}
          <button
            type="button"
            onClick={() => setPickerOpen("ai")}
            disabled={busy}
            className="inline-flex items-center gap-1 rounded-md bg-primary/10 px-2.5 py-1 text-xs font-medium text-primary hover:bg-primary/20 disabled:opacity-50"
          >
            <Wand className="h-3.5 w-3.5" /> Genera con AI
          </button>
          <button
            type="button"
            onClick={() => setPickerOpen("creatomate")}
            disabled={busy}
            className="inline-flex items-center gap-1 rounded-md bg-primary/10 px-2.5 py-1 text-xs font-medium text-primary hover:bg-primary/20 disabled:opacity-50"
          >
            <Clapperboard className="h-3.5 w-3.5" /> Crea visual
          </button>
          <button
            type="button"
            onClick={() => setPickerOpen("video")}
            disabled={busy || !currentAsset}
            className="inline-flex items-center gap-1 rounded-md bg-primary/10 px-2.5 py-1 text-xs font-medium text-primary hover:bg-primary/20 disabled:opacity-50"
            title={
              currentAsset ? "Trasforma l'immagine allegata in video" : "Serve un'immagine allegata"
            }
          >
            <Film className="h-3.5 w-3.5" /> Genera video AI
          </button>
          {currentAsset && (
            <button
              type="button"
              onClick={handleDetach}
              disabled={busy}
              className="rounded-md p-1.5 text-danger hover:bg-danger/10 disabled:opacity-50"
              aria-label="Stacca immagine"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="mb-2 rounded-md border border-danger/30 bg-danger/10 px-2 py-1 text-xs text-danger">
          {error}
        </div>
      )}

      {currentAsset ? (
        <div className="flex items-start gap-3">
          {/* Se il media e' un video, usiamo <video> con poster, controls, muted
              e playsinline. Prima renderizzava sempre con <img> -> icona rotta. */}
          {currentAsset.contentType?.startsWith("video/") ? (
            // Video allegato: controls + audio attivo (no muted). Veo 3.1
            // produce video con audio nativo; l'utente puo' silenziarlo
            // dal player se vuole.
            <video
              src={currentAsset.signedUrl}
              controls
              playsInline
              preload="metadata"
              className="h-32 w-32 rounded-md border border-border object-cover"
            />
          ) : (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={currentAsset.signedUrl}
              alt={currentAsset.caption || "immagine allegata"}
              className="h-32 w-32 rounded-md border border-border object-cover"
            />
          )}
          <div className="flex-1 text-xs text-text-muted">
            <div className="font-medium text-text">{currentAsset.caption || "senza caption"}</div>
            {currentAsset.tags.length > 0 && (
              <div className="mt-1 flex flex-wrap gap-1">
                {currentAsset.tags.map((t) => (
                  <span key={t} className="rounded-full bg-surface-muted px-1.5 py-0 text-[10px]">
                    {t}
                  </span>
                ))}
              </div>
            )}
            <a
              href={currentAsset.signedUrl}
              download={`${(currentAsset.caption || "media").replace(/[^a-z0-9-]+/gi, "-").slice(0, 40)}.${
                currentAsset.contentType === "image/png"
                  ? "png"
                  : currentAsset.contentType === "image/webp"
                    ? "webp"
                    : currentAsset.contentType === "image/svg+xml"
                      ? "svg"
                      : "jpg"
              }`}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-2 inline-flex items-center gap-1 rounded-md border border-border bg-surface px-2 py-1 text-[11px] font-medium text-text hover:border-primary/40"
            >
              <Download className="h-3 w-3" /> Scarica HR
            </a>
          </div>
        </div>
      ) : (
        <p className="text-xs text-text-muted">
          Nessuna immagine. Sceglila dalla libreria del marchio (o carica prima nella libreria).
        </p>
      )}

      {/* Modal picker LIBRERIA */}
      {pickerOpen === "library" && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          onClick={() => setPickerOpen(null)}
          role="dialog"
          aria-modal="true"
        >
          <div
            className="max-h-[80vh] w-full max-w-3xl overflow-hidden rounded-xl border border-border bg-surface shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-border p-4">
              <h2
                className="text-lg font-bold text-text"
                style={{ fontFamily: "var(--font-bricolage)" }}
              >
                Scegli immagine dalla libreria
              </h2>
              <button
                type="button"
                onClick={() => setPickerOpen(null)}
                className="rounded-md p-1.5 text-text-muted hover:bg-surface-muted"
                aria-label="Chiudi"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="max-h-[60vh] overflow-y-auto p-4">
              {availableAssets.length === 0 ? (
                <div className="p-6 text-center text-sm text-text-muted">
                  Nessuna immagine in libreria. Caricala prima da{" "}
                  <a href={`/marchi/${brandSlug}/media`} className="underline hover:text-primary">
                    Libreria media
                  </a>
                  .
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4">
                  {availableAssets.map((a) => {
                    const isCurrent = currentAsset?.id === a.id;
                    return (
                      <button
                        key={a.id}
                        type="button"
                        onClick={() => !isCurrent && handleAttach(a.id)}
                        disabled={busy || isCurrent}
                        className={`group relative overflow-hidden rounded-lg border-2 transition-colors ${
                          isCurrent ? "border-success" : "border-border hover:border-primary"
                        }`}
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={a.signedUrl}
                          alt={a.caption || "media"}
                          className="aspect-square w-full object-cover"
                          loading="lazy"
                        />
                        {isCurrent && (
                          <div className="absolute inset-0 flex items-center justify-center bg-success/40">
                            <div className="rounded-full bg-success p-1.5 text-white">
                              <Check className="h-4 w-4" />
                            </div>
                          </div>
                        )}
                        {busy && !isCurrent && (
                          <div className="absolute inset-0 flex items-center justify-center bg-black/40">
                            <Loader2 className="h-6 w-6 animate-spin text-white" />
                          </div>
                        )}
                        <div className="border-t border-border bg-surface p-1.5">
                          <div className="truncate text-[10px] text-text">
                            {a.caption || (
                              <span className="italic text-text-muted">no caption</span>
                            )}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Modal picker TEMPLATE */}
      {pickerOpen === "template" && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          onClick={() => {
            setPickerOpen(null);
            setSelectedTemplate(null);
          }}
          role="dialog"
          aria-modal="true"
        >
          <div
            className="max-h-[85vh] w-full max-w-2xl overflow-hidden rounded-xl border border-border bg-surface shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-border p-4">
              <h2
                className="flex items-center gap-2 text-lg font-bold text-text"
                style={{ fontFamily: "var(--font-bricolage)" }}
              >
                <LayoutTemplate className="h-5 w-5 text-primary" />
                {selectedTemplate ? `Compila: ${selectedTemplate.name}` : "Scegli template"}
              </h2>
              <button
                type="button"
                onClick={() => {
                  setPickerOpen(null);
                  setSelectedTemplate(null);
                }}
                className="rounded-md p-1.5 text-text-muted hover:bg-surface-muted"
                aria-label="Chiudi"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="max-h-[70vh] overflow-y-auto p-4">
              {!selectedTemplate ? (
                availableTemplates.length === 0 ? (
                  <p className="p-6 text-center text-sm text-text-muted">
                    Nessun template disponibile per questo marchio.
                  </p>
                ) : (
                  <>
                    {suggestedTemplate && (
                      <div className="mb-3 rounded-md border border-primary/30 bg-primary/5 p-3">
                        <div className="flex items-start gap-2">
                          <Wand2 className="mt-0.5 h-4 w-4 text-primary" />
                          <div className="flex-1 text-xs">
                            <div className="font-medium text-text">
                              Suggerito: {suggestedTemplate.name}
                            </div>
                            <p className="mt-0.5 text-text-muted">
                              Scelto automaticamente dal topic del draft. Puoi comunque scegliere un
                              altro template dalla lista.
                            </p>
                            <button
                              type="button"
                              onClick={() => {
                                handleTemplatePick(suggestedTemplate);
                                // Precompila: prima deterministico (immediate),
                                // poi Gemini sovrascrive i campi title/subtitle/
                                // cta (async). Passa il template esplicito per
                                // evitare race con setSelectedTemplate.
                                handleAutofillFromDraft(suggestedTemplate);
                              }}
                              className="mt-2 inline-flex items-center gap-1 rounded-md bg-primary px-2.5 py-1 text-xs font-medium text-white hover:bg-primary-hover"
                            >
                              <Wand2 className="h-3 w-3" />
                              Usa suggerito + compila dal draft
                            </button>
                          </div>
                        </div>
                      </div>
                    )}
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      {availableTemplates.map((t) => (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => handleTemplatePick(t)}
                          className={`rounded-lg border p-3 text-left hover:border-primary/50 ${
                            t.id === suggestedTemplate?.id
                              ? "border-primary/60 bg-primary/5"
                              : "border-border bg-surface"
                          }`}
                        >
                          <div className="flex items-center gap-1.5">
                            <span className="text-sm font-medium text-text">{t.name}</span>
                            {t.id === suggestedTemplate?.id && (
                              <span className="rounded-full bg-primary/20 px-1.5 py-0.5 text-[9px] font-medium uppercase tracking-wider text-primary">
                                Suggerito
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 text-[11px] text-text-muted">{t.description}</div>
                          <div className="mt-1 text-[10px] text-text-muted/70">
                            {t.fields.length} campi · formato {t.format}
                          </div>
                        </button>
                      ))}
                    </div>
                  </>
                )
              ) : (
                <form onSubmit={handleGenerateTemplate} className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => setSelectedTemplate(null)}
                      className="text-xs text-text-muted underline hover:text-primary"
                    >
                      ← scegli altro template
                    </button>
                    {draftContext && (
                      <button
                        type="button"
                        onClick={() => handleAutofillFromDraft()}
                        className="inline-flex items-center gap-1 rounded-md border border-primary/40 bg-primary/5 px-2.5 py-1 text-xs font-medium text-primary hover:bg-primary/10"
                      >
                        <Wand2 className="h-3 w-3" />
                        Compila dal draft
                      </button>
                    )}
                  </div>
                  {selectedTemplate.fields.map((f) => (
                    <label key={f.key} className="block">
                      <span className="text-xs font-medium text-text">
                        {f.label}
                        {f.required && <span className="ml-1 text-danger">*</span>}
                      </span>
                      {f.multiline ? (
                        <textarea
                          value={templateFields[f.key] ?? ""}
                          onChange={(e) =>
                            setTemplateFields({ ...templateFields, [f.key]: e.target.value })
                          }
                          required={f.required}
                          maxLength={f.maxLength ?? 500}
                          rows={3}
                          placeholder={f.placeholder}
                          className="mt-0.5 w-full rounded-md border border-border bg-bg px-3 py-2 text-sm text-text focus:border-primary focus:outline-none"
                        />
                      ) : (
                        <input
                          type="text"
                          value={templateFields[f.key] ?? ""}
                          onChange={(e) =>
                            setTemplateFields({ ...templateFields, [f.key]: e.target.value })
                          }
                          required={f.required}
                          maxLength={f.maxLength ?? 200}
                          placeholder={f.placeholder}
                          className="mt-0.5 w-full rounded-md border border-border bg-bg px-3 py-2 text-sm text-text focus:border-primary focus:outline-none"
                        />
                      )}
                    </label>
                  ))}
                  <div className="flex items-center justify-between gap-2 border-t border-border pt-3">
                    <p className="text-[11px] text-text-muted">
                      La generazione richiede ~2-3 secondi.
                    </p>
                    <button
                      type="submit"
                      disabled={busy}
                      className="inline-flex items-center gap-1 rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-white hover:bg-primary-hover disabled:opacity-50"
                    >
                      {busy ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Sparkles className="h-3.5 w-3.5" />
                      )}
                      Genera immagine
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>
        </div>
      )}

      {pickerOpen === "ai" && (
        <div className="mt-3">
          <AiGeneratePanel draftId={draftId} onClose={() => setPickerOpen(null)} />
        </div>
      )}

      {pickerOpen === "creatomate" && (
        <div className="mt-3">
          <CreatomatePanel
            brandId={brandId}
            draftId={draftId}
            templates={creatomateTemplates}
            draftContext={{
              themeInput: draftContext?.themeInput ?? "",
              generatedText: draftContext?.generatedText ?? "",
            }}
            // Libreria del marchio per il variant Reel 15s multi-clip.
            libraryAssets={availableAssets.map((a) => ({
              id: a.id,
              signedUrl: a.signedUrl,
              contentType: a.contentType,
              caption: a.caption ?? "",
            }))}
            onClose={() => setPickerOpen(null)}
          />
        </div>
      )}

      {pickerOpen === "video" && (
        <div className="mt-3">
          <FalVideoPanel
            brandId={brandId}
            draftId={draftId}
            hasImage={!!currentAsset && !currentAsset.contentType?.startsWith("video/")}
            attachedIsVideo={!!currentAsset?.contentType?.startsWith("video/")}
            draftText={draftContext?.generatedText ?? draftContext?.themeInput ?? ""}
            onClose={() => setPickerOpen(null)}
          />
        </div>
      )}
    </div>
  );
}
