"use client";

// UI di amministrazione marchi: aggiungi / modifica / archivia / ripristina.
// Server actions gia esistenti in m02-brand/public. Dialog nativi (no shadcn dialog).

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  MoreVertical,
  Plus,
  Pencil,
  Archive,
  ArchiveRestore,
  ExternalLink,
  Palette,
  Upload,
  Trash2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import {
  createBrandSafe,
  updateBrand,
  archiveBrand,
  restoreBrand,
  uploadBrandLogo,
  removeBrandLogo,
  BRAND_FONTS_ALLOWED,
  type Brand,
} from "@/modules/m02-brand/public";
import { BrandLogo } from "@/components/brand/brand-logo";

type Props = {
  brands: Brand[];
  showArchived: boolean;
};

function slugify(name: string): string {
  return name
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 50);
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString("it-IT", {
    day: "2-digit",
    month: "long",
    year: "numeric",
  });
}

// Blocco AJ (FASE 3): indicatore completamento brand kit.
// Campi considerati: logo, color (sempre presente ma deve essere != default
// placeholder), font_family (non default), address, phone. Totale 5.
// Nota: il brand kit "completo" include anche tono, contesto, vincoli nel
// detail /marchi/<slug> — qui mostriamo solo i campi strutturali che lo
// Spot 15s premium usa effettivamente.
function computeBrandKitCompletion(brand: Brand): {
  pct: number;
  missing: string[];
  done: string[];
} {
  const checks: { key: string; label: string; ok: boolean }[] = [
    { key: "logo", label: "Logo", ok: !!brand.logoUrl?.trim() },
    { key: "color", label: "Colore", ok: !!brand.color && brand.color !== "#000000" },
    { key: "font", label: "Font", ok: !!brand.fontFamily?.trim() },
    { key: "address", label: "Indirizzo", ok: !!brand.address?.trim() },
    { key: "phone", label: "Telefono", ok: !!brand.phone?.trim() },
  ];
  const done = checks.filter((c) => c.ok).map((c) => c.label);
  const missing = checks.filter((c) => !c.ok).map((c) => c.label);
  const pct = Math.round((done.length / checks.length) * 100);
  return { pct, missing, done };
}

function BrandKitProgress({ brand }: { brand: Brand }) {
  const { pct, missing } = computeBrandKitCompletion(brand);
  const color =
    pct >= 100
      ? "bg-success text-white"
      : pct >= 60
        ? "bg-amber-400 text-amber-950"
        : "bg-danger/80 text-white";
  return (
    <div className="flex items-center gap-2">
      <span
        className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ${color}`}
        title={
          missing.length > 0
            ? `Da completare: ${missing.join(", ")}`
            : "Brand kit completo"
        }
      >
        {pct}%
      </span>
      {missing.length > 0 && (
        <span className="text-[11px] text-text-muted">
          Manca: {missing.slice(0, 2).join(", ")}
          {missing.length > 2 && "…"}
        </span>
      )}
    </div>
  );
}

export function BrandsAdminClient({ brands, showArchived }: Props) {
  const router = useRouter();
  const [editing, setEditing] = useState<Brand | null>(null);
  const [creating, setCreating] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [, startTransition] = useTransition();

  function handleArchive(brand: Brand) {
    setBusyId(brand.id);
    startTransition(async () => {
      try {
        await archiveBrand(brand.id);
        router.refresh();
      } catch (e) {
        setError(e instanceof Error ? e.message : "Errore archiviazione");
      } finally {
        setBusyId(null);
      }
    });
  }

  function handleRestore(brand: Brand) {
    setBusyId(brand.id);
    startTransition(async () => {
      try {
        await restoreBrand(brand.id);
        router.refresh();
      } catch (e) {
        setError(e instanceof Error ? e.message : "Errore ripristino");
      } finally {
        setBusyId(null);
      }
    });
  }

  // Blocco AN round 3: toggle Modalità test direttamente dalla lista marchi.
  // Andrea cercava il toggle nel modal di Modifica — adesso lo trova anche
  // direttamente come pulsante accanto al nome del marchio.
  function handleToggleTestMode(brand: Brand) {
    setBusyId(brand.id);
    const next = !brand.testModeEnabled;
    startTransition(async () => {
      try {
        await updateBrand(brand.id, { testModeEnabled: next });
        router.refresh();
      } catch (e) {
        setError(e instanceof Error ? e.message : "Errore toggle Modalità test");
      } finally {
        setBusyId(null);
      }
    });
  }

  return (
    <>
      {error && (
        <div className="mb-3 rounded-md border border-danger/30 bg-danger/10 px-3 py-2 text-sm text-danger">
          {error}{" "}
          <button
            type="button"
            onClick={() => setError(null)}
            className="underline"
            aria-label="Chiudi errore"
          >
            chiudi
          </button>
        </div>
      )}

      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs">
          <Link
            href="/marchi"
            className={`rounded-md px-2.5 py-1 font-medium ${
              !showArchived
                ? "bg-primary/10 text-primary"
                : "text-text-muted hover:bg-surface-muted"
            }`}
          >
            Attivi
          </Link>
          <Link
            href="/marchi?showArchived=1"
            className={`rounded-md px-2.5 py-1 font-medium ${
              showArchived ? "bg-primary/10 text-primary" : "text-text-muted hover:bg-surface-muted"
            }`}
          >
            Archiviati
          </Link>
        </div>
        {!showArchived && (
          <Button
            className="bg-primary text-white hover:bg-primary-hover"
            onClick={() => setCreating(true)}
          >
            <Plus className="mr-2 h-4 w-4" /> Aggiungi marchio
          </Button>
        )}
      </div>

      <div className="rounded-lg border border-border bg-surface">
        <table className="w-full text-sm">
          <thead className="border-b border-border text-left text-xs uppercase tracking-wider text-text-muted">
            <tr>
              <th className="w-16 p-3">Logo</th>
              <th className="p-3">Marchio</th>
              <th className="p-3">Slug</th>
              <th className="p-3">Test mode</th>
              <th className="p-3">Colore</th>
              <th className="p-3">Brand kit</th>
              <th className="p-3">Creato</th>
              <th className="w-10 p-3"></th>
            </tr>
          </thead>
          <tbody>
            {brands.length === 0 ? (
              <tr>
                <td colSpan={8} className="p-6 text-center text-text-muted">
                  {showArchived
                    ? "Nessun marchio archiviato."
                    : "Nessun marchio attivo. Clicca 'Aggiungi marchio' per crearne uno."}
                </td>
              </tr>
            ) : (
              brands.map((b) => (
                <tr
                  key={b.id}
                  className={`border-b border-border/60 last:border-0 hover:bg-surface-muted ${
                    b.isArchived ? "opacity-60" : ""
                  }`}
                >
                  <td className="p-3">
                    <BrandLogo
                      logoUrl={b.logoUrl}
                      name={b.displayName}
                      brandColor={b.color}
                      size="md"
                      rounded="md"
                    />
                  </td>
                  <td className="p-3">
                    <div className="flex items-center gap-2">
                      <span className="font-medium text-text">{b.displayName}</span>
                      {b.testModeEnabled && (
                        <span className="rounded-full bg-amber-400 px-2 py-0.5 text-[10px] font-bold uppercase tracking-widest text-amber-950">
                          TEST
                        </span>
                      )}
                      {b.isArchived && (
                        <span className="rounded-full border border-text-muted/30 bg-text-muted/10 px-2 py-0.5 text-[10px] font-medium uppercase text-text-muted">
                          Archiviato
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="p-3">
                    <code className="rounded bg-surface-muted px-1.5 py-0.5 text-xs">{b.slug}</code>
                  </td>
                  {/* Blocco AN round 4: Modalità test come colonna
                      dedicata con bottone toggle DIRETTO in riga.
                      Impossibile da mancare come richiesto Andrea. */}
                  <td className="p-3">
                    <button
                      type="button"
                      onClick={() => handleToggleTestMode(b)}
                      disabled={busyId === b.id || b.isArchived}
                      className={`inline-flex items-center gap-1 rounded-full border-2 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-widest transition-colors disabled:opacity-50 ${
                        b.testModeEnabled
                          ? "border-amber-500 bg-amber-400 text-amber-950 hover:bg-amber-300"
                          : "border-border bg-surface text-text-muted hover:border-amber-400 hover:text-amber-800"
                      }`}
                      title={
                        b.testModeEnabled
                          ? "Modalità test ATTIVA — clicca per spegnerla"
                          : "Modalità test SPENTA — clicca per attivarla"
                      }
                    >
                      {b.testModeEnabled ? "TEST ON" : "Test OFF"}
                    </button>
                  </td>
                  <td className="p-3">
                    <code className="rounded bg-surface-muted px-1.5 py-0.5 text-xs">
                      {b.color}
                    </code>
                  </td>
                  <td className="p-3">
                    <BrandKitProgress brand={b} />
                  </td>
                  <td className="p-3 text-text-muted">{formatDate(b.createdAt)}</td>
                  <td className="p-3 text-right">
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <button
                          type="button"
                          className="rounded p-1 text-text-muted hover:bg-surface-muted"
                          aria-label={`Azioni per ${b.displayName}`}
                          disabled={busyId === b.id}
                        >
                          <MoreVertical className="h-4 w-4" />
                        </button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="w-60">
                        <DropdownMenuItem asChild>
                          <Link href={`/marchi/${b.slug}`}>
                            <ExternalLink className="mr-2 h-4 w-4" /> Apri brand kit
                          </Link>
                        </DropdownMenuItem>
                        <DropdownMenuItem onSelect={() => setEditing(b)}>
                          <Pencil className="mr-2 h-4 w-4" /> Modifica
                        </DropdownMenuItem>
                        <DropdownMenuSeparator />
                        {/* Blocco AN round 3: toggle Modalità test in menu
                            diretto, no bisogno di aprire Modifica */}
                        {!b.isArchived && (
                          <DropdownMenuItem
                            onSelect={() => handleToggleTestMode(b)}
                            className={
                              b.testModeEnabled
                                ? "text-amber-700 focus:text-amber-700"
                                : "text-amber-700/70 focus:text-amber-700"
                            }
                          >
                            <span className="mr-2 inline-flex h-4 w-4 items-center justify-center rounded-full bg-amber-400 text-[9px] font-bold text-amber-950">
                              T
                            </span>
                            Modalità test:{" "}
                            <strong className="ml-1">
                              {b.testModeEnabled ? "attiva — spegni" : "spenta — attiva"}
                            </strong>
                          </DropdownMenuItem>
                        )}
                        <DropdownMenuSeparator />
                        {b.isArchived ? (
                          <DropdownMenuItem onSelect={() => handleRestore(b)}>
                            <ArchiveRestore className="mr-2 h-4 w-4" /> Ripristina
                          </DropdownMenuItem>
                        ) : (
                          <DropdownMenuItem
                            onSelect={() => handleArchive(b)}
                            className="text-danger focus:text-danger"
                          >
                            <Archive className="mr-2 h-4 w-4" /> Archivia
                          </DropdownMenuItem>
                        )}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {creating && (
        <BrandFormDialog
          mode="create"
          onClose={() => {
            setCreating(false);
            setError(null);
          }}
          onError={setError}
          onSuccess={() => {
            setCreating(false);
            router.refresh();
          }}
        />
      )}

      {editing && (
        <BrandFormDialog
          mode="edit"
          brand={editing}
          onClose={() => {
            setEditing(null);
            setError(null);
          }}
          onError={setError}
          onSuccess={() => {
            setEditing(null);
            router.refresh();
          }}
        />
      )}
    </>
  );
}

function BrandFormDialog({
  mode,
  brand,
  onClose,
  onSuccess,
  onError,
}: {
  mode: "create" | "edit";
  brand?: Brand;
  onClose: () => void;
  onSuccess: () => void;
  onError: (msg: string) => void;
}) {
  const [displayName, setDisplayName] = useState(brand?.displayName ?? "");
  const [slug, setSlug] = useState(brand?.slug ?? "");
  const [color, setColor] = useState(brand?.color ?? "#c25a3b");
  const [fontFamily, setFontFamily] = useState(brand?.fontFamily ?? "Bricolage");
  const [emailFromAddress, setEmailFromAddress] = useState(brand?.emailFromAddress ?? "");
  const [emailFromDisplayName, setEmailFromDisplayName] = useState(
    brand?.emailFromDisplayName ?? "",
  );
  const [emailReplyTo, setEmailReplyTo] = useState(brand?.emailReplyTo ?? "");
  const [googlePlaceId, setGooglePlaceId] = useState(brand?.googlePlaceId ?? "");
  const [address, setAddress] = useState(brand?.address ?? "");
  const [phone, setPhone] = useState(brand?.phone ?? "");
  const [testModeEnabled, setTestModeEnabled] = useState(brand?.testModeEnabled ?? false);
  const [instagramPublishEnabled, setInstagramPublishEnabled] = useState(
    brand?.instagramPublishEnabled ?? false,
  );
  // AR sec: NON gestiamo autoPublishFacebookEnabled da questo form. E' una
  // safety control: si modifica solo da /impostazioni/pubblicazione-automatica
  // dove c'e' confirm esplicito. Qui l'inclusione nel payload rischiava di
  // sovrascrivere un flip fatto in parallelo (stale overwrite).
  const [openingHours, setOpeningHours] = useState<
    import("@/modules/m02-brand/public").OpeningHours | null
  >(brand?.openingHours ?? null);
  const [slugTouched, setSlugTouched] = useState(mode === "edit");
  const [submitting, setSubmitting] = useState(false);
  // File logo selezionato in mode=create (upload avviene DOPO la creazione del brand)
  const [pendingLogoFile, setPendingLogoFile] = useState<File | null>(null);
  const [pendingLogoPreview, setPendingLogoPreview] = useState<string | null>(null);

  function handleNameChange(v: string) {
    setDisplayName(v);
    if (!slugTouched && mode === "create") {
      setSlug(slugify(v));
    }
  }

  function handleLogoFileChoice(file: File | null) {
    setPendingLogoFile(file);
    if (pendingLogoPreview) URL.revokeObjectURL(pendingLogoPreview);
    setPendingLogoPreview(file ? URL.createObjectURL(file) : null);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    try {
      if (mode === "create") {
        const res = await createBrandSafe({ displayName, slug, color });
        if (!res.ok) {
          // Mostra messaggio italiano senza triggerare error boundary.
          onError(res.error);
          setSubmitting(false);
          return;
        }
        const created = res.brand;
        if (fontFamily !== "Bricolage") {
          try {
            await updateBrand(created.id, { fontFamily });
          } catch {
            /* font default applicato, non blocca */
          }
        }
        // Sequenziale: dopo aver creato il brand, se c'e un file, uploadalo.
        // Se upload fallisce, il brand esiste comunque — Owner puo ricaricare dopo.
        if (pendingLogoFile) {
          try {
            const fd = new FormData();
            fd.set("logo", pendingLogoFile);
            await uploadBrandLogo(created.id, fd);
          } catch (uploadErr) {
            onError(
              `Marchio creato ma logo non caricato: ${
                uploadErr instanceof Error ? uploadErr.message : "errore upload"
              }. Ricaricalo con Modifica → Logo.`,
            );
            onSuccess();
            return;
          }
        }
      } else if (brand) {
        await updateBrand(brand.id, {
          displayName,
          slug,
          color,
          fontFamily,
          emailFromAddress: emailFromAddress.trim() || null,
          emailFromDisplayName: emailFromDisplayName.trim() || null,
          emailReplyTo: emailReplyTo.trim() || null,
          googlePlaceId: googlePlaceId.trim() || null,
          address: address.trim() || null,
          phone: phone.trim() || null,
          testModeEnabled,
          instagramPublishEnabled,
          // AR sec: autoPublishFacebookEnabled NON incluso qui. Si gestisce
          // da /impostazioni/pubblicazione-automatica (safety-critical).
          openingHours,
        });
      }
      onSuccess();
    } catch (err) {
      onError(err instanceof Error ? err.message : "Errore salvataggio");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
    >
      <div
        className="w-full max-w-md rounded-xl border border-border bg-surface p-5 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <h2
          className="mb-4 text-xl font-bold text-text"
          style={{ fontFamily: "var(--font-bricolage)" }}
        >
          {mode === "create" ? "Aggiungi marchio" : `Modifica ${brand?.displayName}`}
        </h2>
        <form onSubmit={handleSubmit} className="space-y-4">
          <label className="block">
            <span className="text-xs font-medium text-text">Nome</span>
            <input
              type="text"
              value={displayName}
              onChange={(e) => handleNameChange(e.target.value)}
              required
              maxLength={60}
              className="mt-1 w-full rounded-md border border-border bg-bg px-3 py-2 text-sm text-text focus:border-primary focus:outline-none"
              placeholder="es. Nuovo marchio"
              autoFocus
            />
          </label>
          <label className="block">
            <span className="text-xs font-medium text-text">Slug</span>
            <input
              type="text"
              value={slug}
              onChange={(e) => {
                setSlug(e.target.value.toLowerCase());
                setSlugTouched(true);
              }}
              required
              pattern="^[a-z][a-z0-9-]{1,49}$"
              className="mt-1 w-full rounded-md border border-border bg-bg px-3 py-2 font-mono text-sm text-text focus:border-primary focus:outline-none"
              placeholder="es. nuovo-marchio"
            />
            <span className="mt-1 block text-[10px] text-text-muted">
              a-z, 0-9, trattino. Deve iniziare con una lettera.{" "}
              {mode === "edit" && (
                <strong className="text-warning">
                  Attenzione: cambiare lo slug rompe URL bookmarkati.
                </strong>
              )}
            </span>
          </label>
          <label className="block">
            <span className="flex items-center gap-1.5 text-xs font-medium text-text">
              <Palette className="h-3.5 w-3.5" /> Colore identità
            </span>
            <div className="mt-1 flex items-center gap-2">
              <input
                type="color"
                value={color}
                onChange={(e) => setColor(e.target.value)}
                className="h-9 w-14 cursor-pointer rounded-md border border-border bg-bg"
              />
              <input
                type="text"
                value={color}
                onChange={(e) => setColor(e.target.value)}
                required
                pattern="^#[0-9A-Fa-f]{6}$"
                className="flex-1 rounded-md border border-border bg-bg px-3 py-2 font-mono text-sm text-text focus:border-primary focus:outline-none"
                placeholder="#RRGGBB"
              />
            </div>
          </label>

          <label className="block">
            <span className="text-xs font-medium text-text">Font tipografico</span>
            <select
              value={fontFamily}
              onChange={(e) => setFontFamily(e.target.value)}
              className="mt-1 w-full rounded-md border border-border bg-bg px-3 py-2 text-sm text-text focus:border-primary focus:outline-none"
            >
              {BRAND_FONTS_ALLOWED.map((f) => (
                <option key={f} value={f}>
                  {f}
                </option>
              ))}
            </select>
            <span
              className="mt-2 block rounded-md border border-border bg-surface-muted p-3 text-lg"
              style={{ fontFamily: `${fontFamily}, sans-serif` }}
            >
              Aa Bb Cc — {displayName || "Anteprima nome marchio"}
            </span>
          </label>

          {/* Upload logo — disponibile solo in mode edit (serve brand.id) */}
          {mode === "edit" && brand && (
            <BrandLogoUploader
              brand={brand}
              onError={onError}
              onChanged={() => {
                // Non chiudo il dialog: l'Owner puo continuare a modificare altri campi
              }}
            />
          )}

          {/*.2a Identita email per marchio (solo mode edit) */}
          {mode === "edit" && brand && (
            <div className="rounded-md border border-border bg-surface-muted/40 p-3">
              <div className="mb-2">
                <span className="text-xs font-medium text-text">Identità email</span>
                <p className="text-[10px] text-text-muted">
                  Usato quando l&apos;app spedirà email dal marchio. Il dominio deve avere SPF/DKIM
                  configurati.
                </p>
              </div>
              <div className="space-y-2">
                <label className="block">
                  <span className="text-[10px] font-medium text-text-muted">Nome visualizzato</span>
                  <input
                    type="text"
                    value={emailFromDisplayName}
                    onChange={(e) => setEmailFromDisplayName(e.target.value)}
                    maxLength={100}
                    placeholder="es. Lenny — la nostra cucina"
                    className="mt-0.5 w-full rounded-md border border-border bg-bg px-2 py-1.5 text-sm text-text focus:border-primary focus:outline-none"
                  />
                </label>
                <label className="block">
                  <span className="text-[10px] font-medium text-text-muted">
                    Indirizzo mittente
                  </span>
                  <input
                    type="email"
                    value={emailFromAddress}
                    onChange={(e) => setEmailFromAddress(e.target.value)}
                    placeholder="es. hello@lenny.it"
                    className="mt-0.5 w-full rounded-md border border-border bg-bg px-2 py-1.5 font-mono text-sm text-text focus:border-primary focus:outline-none"
                  />
                </label>
                <label className="block">
                  <span className="text-[10px] font-medium text-text-muted">
                    Reply-to (opzionale)
                  </span>
                  <input
                    type="email"
                    value={emailReplyTo}
                    onChange={(e) => setEmailReplyTo(e.target.value)}
                    placeholder="es. info@lenny.it"
                    className="mt-0.5 w-full rounded-md border border-border bg-bg px-2 py-1.5 font-mono text-sm text-text focus:border-primary focus:outline-none"
                  />
                </label>
              </div>
            </div>
          )}

          {/* Google Place ID per M08 recensioni (solo mode edit) */}
          {mode === "edit" && brand && (
            <div className="rounded-md border border-border bg-surface-muted/40 p-3">
              <div className="mb-2">
                <span className="text-xs font-medium text-text">Google Place ID (, opzionale)</span>
                <p className="text-[10px] text-text-muted">
                  Serve per leggere le recensioni Google del marchio. Lascia vuoto se il marchio non
                  ha scheda Google.
                </p>
              </div>
              <label className="block">
                <span className="text-[10px] font-medium text-text-muted">Place ID</span>
                <input
                  type="text"
                  value={googlePlaceId}
                  onChange={(e) => setGooglePlaceId(e.target.value)}
                  placeholder="es. ChIJN1t_tDeuEmsRUsoyG83frY4"
                  className="mt-0.5 w-full rounded-md border border-border bg-bg px-2 py-1.5 font-mono text-sm text-text focus:border-primary focus:outline-none"
                />
                <p className="mt-1 text-[10px] text-text-muted">
                  Trovalo su{" "}
                  <a
                    className="underline"
                    href="https://developers.google.com/maps/documentation/places/web-service/place-id"
                    target="_blank"
                    rel="noopener"
                  >
                    developers.google.com
                  </a>
                  .
                </p>
              </label>
              <OpeningHoursEditor value={openingHours} onChange={setOpeningHours} />
              {/* Blocco AJ (FASE 3): contatti fisici per lo Spot 15s premium. */}
              <div className="mt-3 border-t border-border pt-3">
                <div className="mb-2">
                  <span className="text-xs font-medium text-text">
                    Contatti fisici (per Spot 15s premium)
                  </span>
                  <p className="mt-0.5 text-[11px] text-text-muted">
                    Compaiono nella closing scene dello Spot 15s premium
                    (sotto logo + CTA). Opzionali: se vuoti, la riga contatti
                    non appare.
                  </p>
                </div>
                <label className="block">
                  <span className="text-[10px] font-medium text-text-muted">Indirizzo</span>
                  <input
                    type="text"
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    placeholder="es. Via Roma 12, San Marino"
                    maxLength={120}
                    className="mt-0.5 w-full rounded-md border border-border bg-bg px-2 py-1.5 text-sm text-text focus:border-primary focus:outline-none"
                  />
                </label>
                <label className="mt-2 block">
                  <span className="text-[10px] font-medium text-text-muted">Telefono</span>
                  <input
                    type="tel"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="es. 0549 999999"
                    maxLength={40}
                    className="mt-0.5 w-full rounded-md border border-border bg-bg px-2 py-1.5 text-sm text-text focus:border-primary focus:outline-none"
                  />
                </label>
              </div>

            </div>
          )}

          {/* Blocco AM: Modalità test pubblicazione — card separata ben
              visibile, piazzata subito dopo i contatti nel mode=edit. */}
          {mode === "edit" && brand && (
            <div className="rounded-md border-2 border-amber-400/70 bg-amber-50 p-3 dark:bg-amber-500/10">
              <label className="flex cursor-pointer items-start gap-2">
                <input
                  type="checkbox"
                  checked={testModeEnabled}
                  onChange={(e) => setTestModeEnabled(e.target.checked)}
                  className="mt-1 h-4 w-4 accent-amber-500"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 text-sm font-semibold text-amber-900 dark:text-amber-200">
                    Modalità test pubblicazione
                    {testModeEnabled && (
                      <span className="inline-flex items-center rounded-full bg-amber-400 px-2 py-0.5 text-[10px] font-bold uppercase tracking-widest text-amber-950">
                        TEST attivo
                      </span>
                    )}
                  </div>
                  <p className="mt-1 text-[11px] text-amber-900/80 dark:text-amber-200/70">
                    Quando attiva: le pubblicazioni Facebook vanno con{" "}
                    <code>published=false</code> (visibili solo agli admin della Pagina, in
                    Strumenti di pubblicazione → Post non pubblicati); Instagram viene
                    simulato (nessun post reale). Utile per testare mentre le Pagine sono
                    disattivate. Il pannello appare sulla bozza, sopra &quot;Allega
                    un&apos;immagine&quot;.
                  </p>
                </div>
              </label>
            </div>
          )}

          {/* Blocco AO: toggle "Pubblica anche su Instagram". Separato dal
              test mode: oggi vogliamo FB attivo, IG preparato ma spento. */}
          {mode === "edit" && brand && (
            <div className="rounded-md border-2 border-pink-400/50 bg-pink-50 p-3 dark:bg-pink-500/5">
              <label className="flex cursor-pointer items-start gap-2">
                <input
                  type="checkbox"
                  checked={instagramPublishEnabled}
                  onChange={(e) => setInstagramPublishEnabled(e.target.checked)}
                  className="mt-1 h-4 w-4 accent-pink-500"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 text-sm font-semibold text-pink-900 dark:text-pink-200">
                    Pubblica anche su Instagram
                    {instagramPublishEnabled && (
                      <span className="inline-flex items-center rounded-full bg-pink-400 px-2 py-0.5 text-[10px] font-bold uppercase tracking-widest text-pink-950">
                        IG attivo
                      </span>
                    )}
                  </div>
                  <p className="mt-1 text-[11px] text-pink-900/80 dark:text-pink-200/70">
                    Spento di default: oggi stiamo testando solo Facebook. Quando lo accendi, se
                    l&apos;account IG Business &egrave; collegato in Impostazioni &rarr; Account
                    social, la pubblicazione uscir&agrave; anche su Instagram (via container{" "}
                    <code>/{"{ig-user-id}"}/media</code> + <code>/media_publish</code>).
                  </p>
                </div>
              </label>
            </div>
          )}
          {mode === "create" && (
            <div className="rounded-md border border-border bg-surface-muted/40 p-3">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-xs font-medium text-text">Logo (opzionale)</span>
                <span className="text-[10px] text-text-muted">
                  PNG · JPEG · WebP · SVG · max 2MB
                </span>
              </div>
              <div className="flex items-center gap-3">
                <BrandLogo
                  logoUrl={pendingLogoPreview}
                  name={displayName || "Nuovo marchio"}
                  size="xl"
                  rounded="md"
                />
                <div className="flex-1">
                  <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-border bg-surface px-3 py-1.5 text-xs font-medium text-text hover:border-primary/40">
                    <Upload className="h-3.5 w-3.5" />
                    {pendingLogoFile ? "Sostituisci file" : "Scegli file"}
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/svg+xml"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0] ?? null;
                        handleLogoFileChoice(f);
                        e.target.value = "";
                      }}
                    />
                  </label>
                  {pendingLogoFile && (
                    <button
                      type="button"
                      onClick={() => handleLogoFileChoice(null)}
                      className="ml-2 inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-danger hover:bg-danger/10"
                    >
                      <Trash2 className="h-3.5 w-3.5" /> Rimuovi
                    </button>
                  )}
                  {pendingLogoFile && (
                    <p className="mt-1 text-[10px] text-text-muted">
                      {pendingLogoFile.name} · {Math.round(pendingLogoFile.size / 1024)}KB — verra
                      caricato dopo la creazione.
                    </p>
                  )}
                </div>
              </div>
            </div>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="rounded-md px-3 py-1.5 text-sm text-text-muted hover:bg-surface-muted disabled:opacity-50"
            >
              Annulla
            </button>
            <button
              type="submit"
              disabled={submitting || !displayName.trim() || !slug.trim()}
              className="rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-white hover:bg-primary-hover disabled:opacity-50"
            >
              {submitting ? "Salvo…" : mode === "create" ? "Crea" : "Salva"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

// Sotto-componente: sezione upload/remove logo dentro il dialog di edit.
// Isolato in un componente a se perche l'upload usa FormData e non deve rientrare
// nel form principale del dialog (che gestisce nome/slug/colore).
function BrandLogoUploader({
  brand,
  onError,
  onChanged,
}: {
  brand: Brand;
  onError: (msg: string) => void;
  onChanged: () => void;
}) {
  const router = useRouter();
  const [currentLogoUrl, setCurrentLogoUrl] = useState<string | null>(brand.logoUrl);
  const [busy, setBusy] = useState(false);

  async function handleFile(file: File) {
    setBusy(true);
    try {
      const fd = new FormData();
      fd.set("logo", file);
      const updated = await uploadBrandLogo(brand.id, fd);
      setCurrentLogoUrl(updated.logoUrl);
      onChanged();
      router.refresh();
    } catch (err) {
      onError(err instanceof Error ? err.message : "Errore upload logo");
    } finally {
      setBusy(false);
    }
  }

  async function handleRemove() {
    if (!confirm("Rimuovere il logo del marchio?")) return;
    setBusy(true);
    try {
      const updated = await removeBrandLogo(brand.id);
      setCurrentLogoUrl(updated.logoUrl);
      onChanged();
      router.refresh();
    } catch (err) {
      onError(err instanceof Error ? err.message : "Errore rimozione logo");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rounded-md border border-border bg-surface-muted/40 p-3">
      <div className="mb-2 flex items-center justify-between">
        <span className="text-xs font-medium text-text">Logo</span>
        <span className="text-[10px] text-text-muted">PNG · JPEG · WebP · SVG · max 2MB</span>
      </div>
      <div className="flex items-center gap-3">
        {/* Preview con sfondo a griglia trasparenza + fondo brand per
            vedere se il PNG è davvero trasparente (clip sul brand color
            nello Spot rivela subito un PNG con sfondo pieno). */}
        <div
          className="rounded-md p-2"
          style={{
            backgroundImage:
              "linear-gradient(45deg, #ddd 25%, transparent 25%), linear-gradient(-45deg, #ddd 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #ddd 75%), linear-gradient(-45deg, transparent 75%, #ddd 75%)",
            backgroundSize: "12px 12px",
            backgroundPosition: "0 0, 0 6px, 6px -6px, -6px 0px",
          }}
        >
          <BrandLogo logoUrl={currentLogoUrl} name={brand.displayName} size="xl" rounded="md" />
        </div>
        <div className="flex-1 space-y-2">
          <label
            className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-border bg-surface px-3 py-1.5 text-xs font-medium text-text hover:border-primary/40 ${
              busy ? "opacity-50" : ""
            }`}
          >
            <Upload className="h-3.5 w-3.5" />
            {busy ? "In corso..." : currentLogoUrl ? "Sostituisci" : "Carica logo"}
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp,image/svg+xml"
              className="hidden"
              disabled={busy}
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) handleFile(f);
                e.target.value = ""; // reset per permettere re-upload stesso file
              }}
            />
          </label>
          {currentLogoUrl && (
            <button
              type="button"
              onClick={handleRemove}
              disabled={busy}
              className="ml-2 inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-danger hover:bg-danger/10 disabled:opacity-50"
            >
              <Trash2 className="h-3.5 w-3.5" /> Rimuovi
            </button>
          )}
          <p className="text-[10px] leading-snug text-text-muted">
            Consigliato: <strong>PNG trasparente</strong> quadrato &ge;512&times;512. Niente
            sfondo bianco: lo useremo anche nello Spot chiusura sopra il colore del marchio.
          </p>
        </div>
      </div>
    </div>
  );
}

// Editor orari apertura settimanali. UI compatta: toggle per giorno + 1
// fascia principale (open/close). Fasce multiple (es. pranzo+cena) non editabili
// qui per semplicità UI; se già presenti vengono preservate ma non visualizzate
// come tali — in futuro upgrade a editor avanzato.
function OpeningHoursEditor({
  value,
  onChange,
}: {
  value: import("@/modules/m02-brand/public").OpeningHours | null;
  onChange: (v: import("@/modules/m02-brand/public").OpeningHours | null) => void;
}) {
  const WEEKDAY_SHORT: Record<string, string> = {
    monday: "Lun",
    tuesday: "Mar",
    wednesday: "Mer",
    thursday: "Gio",
    friday: "Ven",
    saturday: "Sab",
    sunday: "Dom",
  };
  const days = [
    "monday",
    "tuesday",
    "wednesday",
    "thursday",
    "friday",
    "saturday",
    "sunday",
  ] as const;
  const enabled = value !== null;

  function updateDay(day: (typeof days)[number], open: string, close: string) {
    const current = value ?? {
      monday: [],
      tuesday: [],
      wednesday: [],
      thursday: [],
      friday: [],
      saturday: [],
      sunday: [],
    };
    const next = { ...current, [day]: open && close ? [{ open, close }] : [] };
    onChange(next);
  }

  function toggleDay(day: (typeof days)[number], isOpen: boolean) {
    if (isOpen) {
      updateDay(day, "07:30", "19:30");
    } else {
      updateDay(day, "", "");
    }
  }

  return (
    <div className="mt-3 rounded-md border border-border bg-surface p-3">
      <div className="mb-2 flex items-center justify-between gap-3">
        <div>
          <div className="text-xs font-medium text-text">Orari apertura</div>
          <p className="text-[10px] text-text-muted">
            Un solo posto nel sistema. Alimentano scheda Google, risposte automatiche, contenuti.
          </p>
        </div>
        <label className="inline-flex items-center gap-1.5 text-xs">
          <input
            type="checkbox"
            checked={enabled}
            onChange={(e) => {
              if (!e.target.checked) onChange(null);
              else {
                onChange({
                  monday: [{ open: "07:30", close: "19:30" }],
                  tuesday: [{ open: "07:30", close: "19:30" }],
                  wednesday: [{ open: "07:30", close: "19:30" }],
                  thursday: [{ open: "07:30", close: "19:30" }],
                  friday: [{ open: "07:30", close: "19:30" }],
                  saturday: [{ open: "07:30", close: "19:30" }],
                  sunday: [],
                });
              }
            }}
          />
          <span className="text-text-muted">Configura</span>
        </label>
      </div>
      {enabled && value && (
        <div className="space-y-1.5">
          {days.map((d) => {
            const slot = value[d][0];
            const isOpen = Boolean(slot);
            return (
              <div key={d} className="flex items-center gap-2 text-xs">
                <span className="w-10 font-medium text-text">{WEEKDAY_SHORT[d]}</span>
                <input
                  type="checkbox"
                  checked={isOpen}
                  onChange={(e) => toggleDay(d, e.target.checked)}
                />
                {isOpen ? (
                  <>
                    <input
                      type="time"
                      value={slot?.open ?? ""}
                      onChange={(e) => updateDay(d, e.target.value, slot?.close ?? "19:30")}
                      className="rounded border border-border bg-bg px-1.5 py-0.5"
                    />
                    <span className="text-text-muted">–</span>
                    <input
                      type="time"
                      value={slot?.close ?? ""}
                      onChange={(e) => updateDay(d, slot?.open ?? "07:30", e.target.value)}
                      className="rounded border border-border bg-bg px-1.5 py-0.5"
                    />
                  </>
                ) : (
                  <span className="text-text-muted">chiuso</span>
                )}
              </div>
            );
          })}
        </div>
      )}
      {!enabled && (
        <p className="text-[11px] italic text-text-muted">
          Nessun orario configurato (marchio sempre &ldquo;aperto&rdquo;, es. piattaforma digitale).
        </p>
      )}
    </div>
  );
}
