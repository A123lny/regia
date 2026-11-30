"use client";

// Libreria media client: drop area upload + griglia + filtri tag + ricerca caption.
// Ogni asset: preview, caption, tag chips, menu delete/rename.

import { useState, useTransition, useMemo, type DragEvent } from "react";
import { useRouter } from "next/navigation";
import { Upload, Search, Trash2, Tag as TagIcon, Loader2, Download, Wand2 } from "lucide-react";
import type { MediaAsset } from "@/modules/m04-media/public";
import {
  deleteMediaAsset,
  updateMediaAssetCaption,
  updateMediaAssetTags,
  editMediaAssetWithKontextAction,
} from "@/modules/m04-media/public";

type Props = {
  brandId: string;
  brandSlug: string; // reservato per future revalidatePath verso /marchi/[slug]
  initialAssets: MediaAsset[];
};

function formatBytes(n: number): string {
  if (n < 1024) return `${n}B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)}KB`;
  return `${(n / (1024 * 1024)).toFixed(1)}MB`;
}

export function MediaLibraryClient({ brandId, initialAssets }: Props) {
  const router = useRouter();
  const [assets, setAssets] = useState<MediaAsset[]>(initialAssets);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [search, setSearch] = useState("");
  const [selectedTags, setSelectedTags] = useState<Set<string>>(new Set());
  const [editingId, setEditingId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [, startTransition] = useTransition();

  // Estrai tutti i tag esistenti (ordinati per frequenza)
  const allTags = useMemo(() => {
    const counts = new Map<string, number>();
    for (const a of assets) {
      for (const t of a.tags) counts.set(t, (counts.get(t) ?? 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([t]) => t);
  }, [assets]);

  const filtered = useMemo(() => {
    return assets.filter((a) => {
      if (search && !a.caption.toLowerCase().includes(search.toLowerCase())) return false;
      if (selectedTags.size > 0) {
        for (const t of selectedTags) if (!a.tags.includes(t)) return false;
      }
      return true;
    });
  }, [assets, search, selectedTags]);

  async function handleFileUpload(files: FileList | File[]) {
    setUploadError(null);
    const list = Array.from(files);
    setUploading(true);
    try {
      for (const file of list) {
        const fd = new FormData();
        fd.set("file", file);
        fd.set("brandId", brandId);
        try {
          // Upload via API Route invece di Server Action: la Server Action su
          // Vercel dava React error #441 su file medium/grandi. POST classico
          // multipart gestisce meglio il payload.
          const res = await fetch("/api/media/upload", {
            method: "POST",
            body: fd,
          });
          const data = await res.json();
          if (!res.ok || !data.ok) {
            throw new Error(data.error ?? `HTTP ${res.status}`);
          }
          setAssets((prev) => [data.asset as MediaAsset, ...prev]);
        } catch (err) {
          setUploadError(`${file.name}: ${err instanceof Error ? err.message : "errore upload"}`);
        }
      }
      router.refresh();
    } finally {
      setUploading(false);
    }
  }

  function handleDrop(e: DragEvent<HTMLLabelElement>) {
    e.preventDefault();
    setDragActive(false);
    if (e.dataTransfer.files.length > 0) handleFileUpload(e.dataTransfer.files);
  }

  function handleDelete(a: MediaAsset) {
    if (!confirm(`Eliminare "${a.caption || "immagine"}"? Operazione irreversibile.`)) return;
    setBusyId(a.id);
    startTransition(async () => {
      try {
        await deleteMediaAsset(a.id);
        setAssets((prev) => prev.filter((x) => x.id !== a.id));
      } catch (err) {
        setUploadError(err instanceof Error ? err.message : "Errore eliminazione");
      } finally {
        setBusyId(null);
      }
    });
  }

  // Dialog state per "Modifica con AI (FLUX Kontext)". Sostituisce
  // window.prompt() con un pannello in-app che accetta italiano (viene
  // tradotto server-side con Gemini prima dell'invio a FLUX).
  const [kontextAsset, setKontextAsset] = useState<MediaAsset | null>(null);
  const [kontextInstruction, setKontextInstruction] = useState("");
  const [kontextBusy, setKontextBusy] = useState(false);

  function handleKontextEdit(a: MediaAsset) {
    setKontextAsset(a);
    setKontextInstruction("");
    setUploadError(null);
  }

  function submitKontext() {
    if (!kontextAsset) return;
    const instruction = kontextInstruction.trim();
    if (instruction.length < 3) {
      setUploadError("Scrivi almeno 3 caratteri di istruzione.");
      return;
    }
    setKontextBusy(true);
    setUploadError(null);
    startTransition(async () => {
      try {
        const r = await editMediaAssetWithKontextAction({
          assetId: kontextAsset.id,
          editPrompt: instruction,
        });
        if (!r.ok) {
          setUploadError(r.error);
          return;
        }
        setAssets((prev) => [r.asset, ...prev]);
        setKontextAsset(null);
        setKontextInstruction("");
      } finally {
        setKontextBusy(false);
      }
    });
  }

  function toggleTag(t: string) {
    const next = new Set(selectedTags);
    if (next.has(t)) next.delete(t);
    else next.add(t);
    setSelectedTags(next);
  }

  return (
    <>
      {/* Drop zone upload */}
      <label
        onDragEnter={(e) => {
          e.preventDefault();
          setDragActive(true);
        }}
        onDragLeave={(e) => {
          e.preventDefault();
          setDragActive(false);
        }}
        onDragOver={(e) => e.preventDefault()}
        onDrop={handleDrop}
        className={`flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed p-8 text-center transition-colors ${
          dragActive
            ? "border-primary bg-primary/5"
            : "border-border bg-surface hover:border-primary/40"
        } ${uploading ? "opacity-60" : ""}`}
      >
        {uploading ? (
          <Loader2 className="mb-2 h-8 w-8 animate-spin text-primary" />
        ) : (
          <Upload className="mb-2 h-8 w-8 text-text-muted" />
        )}
        <span className="text-sm font-medium text-text">
          {uploading ? "Upload in corso..." : "Trascina qui le immagini o clicca per selezionare"}
        </span>
        <span className="mt-1 text-[11px] text-text-muted">
          PNG · JPEG · WebP · SVG · MP4 · WebM · max 100MB · multi-file
        </span>
        <input
          type="file"
          multiple
          accept="image/png,image/jpeg,image/webp,image/svg+xml,video/mp4,video/webm"
          className="hidden"
          disabled={uploading}
          onChange={(e) => {
            if (e.target.files) handleFileUpload(e.target.files);
            e.target.value = "";
          }}
        />
      </label>

      {uploadError && (
        <div className="rounded-md border border-danger/30 bg-danger/10 px-3 py-2 text-sm text-danger">
          {uploadError}{" "}
          <button
            type="button"
            onClick={() => setUploadError(null)}
            className="underline"
            aria-label="Chiudi errore"
          >
            chiudi
          </button>
        </div>
      )}

      {/* Filtri */}
      <div className="space-y-2">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-text-muted" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Cerca nella caption..."
            className="w-full rounded-md border border-border bg-bg py-2 pl-9 pr-3 text-sm text-text focus:border-primary focus:outline-none"
          />
        </div>
        {allTags.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            <TagIcon className="h-3 w-3 text-text-muted" />
            {allTags.map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => toggleTag(t)}
                className={`rounded-full px-2 py-0.5 text-[11px] font-medium transition-colors ${
                  selectedTags.has(t)
                    ? "bg-primary/15 text-primary"
                    : "border border-border bg-surface-muted text-text-muted hover:border-primary/40"
                }`}
              >
                {t}
              </button>
            ))}
            {selectedTags.size > 0 && (
              <button
                type="button"
                onClick={() => setSelectedTags(new Set())}
                className="text-[10px] text-text-muted underline hover:text-primary"
              >
                svuota
              </button>
            )}
          </div>
        )}
      </div>

      {/* Griglia */}
      {filtered.length === 0 ? (
        <div className="rounded-lg border border-border bg-surface p-10 text-center text-sm text-text-muted">
          {assets.length === 0
            ? "Nessuna immagine ancora. Carica la prima trascinandola nell'area sopra."
            : "Nessun risultato per i filtri attivi."}
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
          {filtered.map((a) => {
            const isEditing = editingId === a.id;
            const isBusy = busyId === a.id;
            return (
              <div
                key={a.id}
                className="relative overflow-hidden rounded-lg border border-border bg-surface"
              >
                {/* Wrapper SOLO per l'immagine + overlay. L'info bar sotto
                 non e' dentro questo group, cosi' l'overlay NON copre il
                 bottone "Salva" del MetaEditor quando isEditing=true. */}
                <div className="group relative">
                  {a.contentType.startsWith("video/") ? (
                    <video
                      src={a.signedUrl}
                      className="aspect-square w-full bg-black object-cover"
                      preload="metadata"
                      playsInline
                      muted
                      controls
                    />
                  ) : (
                    /* eslint-disable-next-line @next/next/no-img-element */
                    <img
                      src={a.signedUrl}
                      alt={a.caption || "media"}
                      className="aspect-square w-full object-cover"
                      loading="lazy"
                    />
                  )}
                  {/* Overlay actions on hover (solo sull'immagine). */}
                  <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/70 via-black/20 to-transparent p-2 opacity-0 transition-opacity group-hover:opacity-100">
                    <div className="pointer-events-auto flex items-center justify-between gap-1">
                      <button
                        type="button"
                        onClick={() => setEditingId(isEditing ? null : a.id)}
                        className="rounded-md bg-white/90 px-2 py-1 text-[10px] font-medium text-text hover:bg-white"
                      >
                        {isEditing ? "Chiudi" : "Modifica"}
                      </button>
                      <div className="flex items-center gap-1">
                        <a
                          href={a.signedUrl}
                          download={`${(a.caption || "media").replace(/[^a-z0-9-]+/gi, "-").slice(0, 40)}.${
                            a.contentType === "image/png"
                              ? "png"
                              : a.contentType === "image/webp"
                                ? "webp"
                                : a.contentType === "image/svg+xml"
                                  ? "svg"
                                  : "jpg"
                          }`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="rounded-md bg-white/90 p-1.5 text-text hover:bg-white"
                          aria-label="Scarica alta risoluzione"
                          title="Scarica alta risoluzione"
                        >
                          <Download className="h-3 w-3" />
                        </a>
                        <button
                          type="button"
                          onClick={() => handleKontextEdit(a)}
                          disabled={isBusy}
                          className="rounded-md bg-primary/90 p-1.5 text-white hover:bg-primary disabled:opacity-50"
                          aria-label="Modifica con AI (FLUX Kontext)"
                          title="Modifica con AI — ~$0.04"
                        >
                          <Wand2 className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(a)}
                          disabled={isBusy}
                          className="rounded-md bg-danger/90 p-1.5 text-white hover:bg-danger disabled:opacity-50"
                          aria-label="Elimina"
                        >
                          {isBusy ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <Trash2 className="h-3 w-3" />
                          )}
                        </button>
                      </div>
                    </div>
                  </div>
                  {/* /wrapper group immagine */}
                </div>
                {/* Info bar sotto */}
                <div className="border-t border-border p-2">
                  {isEditing ? (
                    <MetaEditor
                      asset={a}
                      onSaved={(updated) => {
                        setAssets((prev) => prev.map((x) => (x.id === updated.id ? updated : x)));
                        setEditingId(null);
                      }}
                      onError={(msg) => setUploadError(msg)}
                    />
                  ) : (
                    <>
                      <div className="truncate text-[11px] font-medium text-text">
                        {a.caption || <span className="text-text-muted italic">senza caption</span>}
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-0.5">
                        {a.tags.slice(0, 3).map((t) => (
                          <span
                            key={t}
                            className="rounded-full bg-surface-muted px-1.5 py-0 text-[9px] text-text-muted"
                          >
                            {t}
                          </span>
                        ))}
                        {a.tags.length > 3 && (
                          <span className="text-[9px] text-text-muted">+{a.tags.length - 3}</span>
                        )}
                      </div>
                      <div className="mt-0.5 text-[9px] text-text-muted/70">
                        {formatBytes(a.sizeBytes)}
                      </div>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Dialog "Modifica con AI" (FLUX Kontext). Il prompt in italiano
       viene tradotto server-side con Gemini prima di finire a FLUX. */}
      {kontextAsset && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          onClick={() => !kontextBusy && setKontextAsset(null)}
          role="dialog"
          aria-modal="true"
        >
          <div
            className="w-full max-w-lg rounded-xl border border-border bg-surface p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex items-start justify-between gap-3">
              <div>
                <h2
                  className="text-xl font-bold text-text"
                  style={{ fontFamily: "var(--font-bricolage)" }}
                >
                  Modifica con AI
                </h2>
                <p className="mt-0.5 text-[11px] text-text-muted">
                  Scrivi in italiano cosa vuoi cambiare. Viene tradotto automaticamente in inglese e
                  inviato a FLUX Kontext (~$0.04).
                </p>
              </div>
              <button
                type="button"
                onClick={() => !kontextBusy && setKontextAsset(null)}
                disabled={kontextBusy}
                className="rounded p-1 text-text-muted hover:bg-surface-muted disabled:opacity-50"
                aria-label="Chiudi"
              >
                ✕
              </button>
            </div>

            <div className="mb-3 flex gap-3">
              <div className="flex-shrink-0">
                <div className="mb-1 text-[10px] font-medium uppercase text-text-muted">
                  Originale
                </div>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={kontextAsset.signedUrl}
                  alt=""
                  className="h-28 w-28 rounded-md border border-border object-cover"
                />
              </div>
              <div className="flex-1">
                <label className="mb-1 block text-[11px] font-medium text-text">
                  Cosa vuoi cambiare?
                </label>
                <textarea
                  value={kontextInstruction}
                  onChange={(e) => setKontextInstruction(e.target.value)}
                  disabled={kontextBusy}
                  rows={5}
                  maxLength={500}
                  placeholder="Es. sostituisci lo sfondo con un locale accogliente, oppure: aggiungi luce calda, aspetto editoriale"
                  className="w-full rounded-md border border-border bg-bg px-2.5 py-2 text-xs"
                  autoFocus
                />
                <div className="mt-0.5 text-right text-[10px] text-text-muted">
                  {kontextInstruction.length}/500
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 border-t border-border pt-3">
              <p className="text-[11px] text-text-muted">
                L&apos;immagine modificata entra in Libreria. L&apos;originale resta.
              </p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setKontextAsset(null)}
                  disabled={kontextBusy}
                  className="rounded-md border border-border px-3 py-1.5 text-xs font-medium hover:bg-surface-muted disabled:opacity-50"
                >
                  Annulla
                </button>
                <button
                  type="button"
                  onClick={submitKontext}
                  disabled={kontextBusy || kontextInstruction.trim().length < 3}
                  className="inline-flex items-center gap-1.5 rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-white hover:bg-primary-hover disabled:opacity-50"
                >
                  {kontextBusy ? (
                    <>
                      <Loader2 className="h-3 w-3 animate-spin" /> Genero…
                    </>
                  ) : (
                    <>
                      <Wand2 className="h-3 w-3" /> Genera modifica
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

function MetaEditor({
  asset,
  onSaved,
  onError,
}: {
  asset: MediaAsset;
  onSaved: (asset: MediaAsset) => void;
  onError: (msg: string) => void;
}) {
  const [caption, setCaption] = useState(asset.caption);
  const [tagsCsv, setTagsCsv] = useState(asset.tags.join(", "));
  const [saving, setSaving] = useState(false);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    // Save SEMPRE caption + tags, senza comparazioni fragili (trim mismatch,
    // null vs "", whitespace invisibili). Il server fa dedup e la chiamata
    // è idempotente: un save senza modifiche costa un roundtrip ma non
    // perde mai l'input dell'utente.
    try {
      let updated = await updateMediaAssetCaption(asset.id, caption);
      updated = await updateMediaAssetTags(asset.id, tagsCsv);
      onSaved(updated);
    } catch (err) {
      onError(err instanceof Error ? err.message : "Errore salvataggio");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={handleSave} className="space-y-1">
      <input
        type="text"
        value={caption}
        onChange={(e) => setCaption(e.target.value)}
        maxLength={500}
        placeholder="Caption"
        className="w-full rounded-md border border-border bg-bg px-1.5 py-1 text-[11px] text-text focus:border-primary focus:outline-none"
      />
      <input
        type="text"
        value={tagsCsv}
        onChange={(e) => setTagsCsv(e.target.value)}
        placeholder="tag1, tag2"
        className="w-full rounded-md border border-border bg-bg px-1.5 py-1 text-[11px] text-text focus:border-primary focus:outline-none"
      />
      <button
        type="submit"
        disabled={saving}
        className="w-full rounded-md bg-primary py-1 text-[10px] font-medium text-white hover:bg-primary-hover disabled:opacity-50"
      >
        {saving ? "Salvo..." : "Salva"}
      </button>
    </form>
  );
}
