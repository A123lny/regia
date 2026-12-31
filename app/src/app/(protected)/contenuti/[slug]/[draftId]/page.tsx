import type { Metadata } from "next";

export const metadata: Metadata = { title: "Dettaglio contenuto" };

// generateFromTemplate (server action da questa pagina) è CPU-bound su
// satori + resvg-wasm: concedi fino a 60s (default 10s) per evitare che
// la funzione muoia a meta' render su cold-start.
export const maxDuration = 60;

import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Check } from "lucide-react";
import { getSessionOrRedirect } from "@/lib/auth/session";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  getContentDraft,
  approveContentDraft,
  unscheduleContentDraft,
  markContentDraftPublished,
} from "@/modules/m03-editorial/public";
import type { ContentDraftStatus } from "@/modules/m03-editorial/public";
import {
  getMediaAssetById,
  listMediaAssetsByBrand,
  listTemplatesForBrand,
} from "@/modules/m04-media/public";
import {
  getLatestFalVideoJobForDraft,
  completeFalVideoJob,
} from "@/modules/m04-media/server";
import { getBrandBySlug } from "@/modules/m02-brand/public";
import { BrandLogo } from "@/components/brand/brand-logo";
import { listBrandTemplates } from "@/modules/m15-creatomate/public";
import { ScheduleDraftForm } from "./schedule-form";
import { MaterialRequestForm } from "./material-request-form";
import { DraftMediaPicker } from "./media-picker";
import { TestPublishPanel } from "./test-publish-panel";
import { FacebookPublishPanel } from "./facebook-publish-panel";
import { listBrandSocialAccounts } from "@/modules/m02-brand/public";
import {
  getBrandAdAccount,
  getAdsOrgConfig,
  listAdvertisingBudgets,
} from "@/modules/m13-governance/public";
// listMetaTestPostsForDraft resta nel public M02 (è un repo); le action
// stanno in test-publish-actions co-locate alla pagina.
import { listMetaTestPostsForDraft } from "@/modules/m02-brand/public";
import { RejectDraftForm } from "./reject-draft-form";
import { ChannelPreviews } from "./channel-previews";
import { SeoHintsCard } from "./seo-hints-card";
import { UtmPreviewCard } from "@/components/editorial/utm-preview-card";
import { TopicLabelEditor } from "@/components/editorial/topic-label-editor";
import { DraftTextEditor } from "@/components/editorial/draft-text-editor";

function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString("it-IT", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function StatusBadge({
  status,
  publishErrorCode,
}: {
  status: ContentDraftStatus;
  publishErrorCode?: string | null;
}) {
  // Blocco AS: MANUAL_REMOVED e' uno stato "pubblicato ma cancellato a mano
  // da FB". Priorita' sopra lo status='published'.
  if (publishErrorCode === "MANUAL_REMOVED") {
    return (
      <Badge className="border border-text-muted/40 bg-surface-muted text-text-muted">
        Rimosso da Facebook
      </Badge>
    );
  }
  if (status === "approved") {
    return <Badge className="border border-success/30 bg-success/15 text-success">Approvato</Badge>;
  }
  if (status === "rejected") {
    return <Badge className="border border-danger/30 bg-danger/15 text-danger">Rifiutato</Badge>;
  }
  if (status === "scheduled") {
    return (
      <Badge className="border border-primary/30 bg-primary/10 text-primary">Programmato</Badge>
    );
  }
  if (status === "published") {
    return (
      <Badge className="border border-text-muted/30 bg-text-muted/10 text-text-muted">
        Pubblicato
      </Badge>
    );
  }
  return <Badge className="border border-border bg-surface-muted text-text-muted">Bozza</Badge>;
}

export default async function DraftDetailPage({
  params,
}: {
  params: Promise<{ slug: string; draftId: string }>;
}) {
  const session = await getSessionOrRedirect();

  const { slug, draftId } = await params;
  // UUID gate: id non-UUID farebbe throw "invalid UUID syntax" dal DB
  // -> error boundary con messaggio tecnico. Gestiamolo come notFound().
  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!UUID_RE.test(draftId)) notFound();
  const draft = await getContentDraft(draftId, session.organizationId);
  if (!draft) notFound();

  // Blocco AM: test posts di questa bozza (per il pannello "Pubblica in test").
  // Visibile solo se brand.testModeEnabled.
  const testPosts = await listMetaTestPostsForDraft(
    session.organizationId,
    draftId,
  ).catch(() => []);

  // Blocco AO: verifica collegamento Facebook/Instagram del brand (per
  // pannello "Pubblica ora" + indicatore canali destinazione).
  const socialAccounts = draft.brandId
    ? await listBrandSocialAccounts(session.organizationId, draft.brandId).catch(() => [])
    : [];
  const facebookConnected = socialAccounts.some(
    (a) =>
      a.platform === "facebook" &&
      a.isConnected &&
      !!a.credentials?.["page_access_token"],
  );
  const instagramConnected = socialAccounts.some(
    (a) => a.platform === "instagram" && a.isConnected,
  );

  // Blocco AS D: info per il bottone "Sponsorizza" (sempre visibile sui
  // published non-TEST, disabilitato con motivo). Letto a livello org +
  // per il brand specifico.
  const [adAccount, adsOrgCfg, allBudgets] = draft.brandId
    ? await Promise.all([
        getBrandAdAccount(session.organizationId, draft.brandId).catch(() => null),
        getAdsOrgConfig(session.organizationId).catch(() => null),
        listAdvertisingBudgets(session.organizationId).catch(() => []),
      ])
    : [null, null, []];
  const adAccountLinked = !!adAccount?.adAccountId;
  const metaAppLiveMode = adsOrgCfg?.metaAppLiveMode ?? false;
  const metaAdsGlobalStop = adsOrgCfg?.globalStopEnabled ?? false;
  const metaAdsBrandEnabled = Boolean(
    allBudgets.find(
      (b) => b.brandId === draft.brandId && b.category === "social_sponsored" && b.enabled,
    ),
  );

  // Immagine allegata + libreria disponibile per il picker.
  // Plus: ultimo job video fal (per mostrare lo stato "in elaborazione"
  // anche dopo reload — Blocco AB fix async flow).
  let pendingVideoJob = await getLatestFalVideoJobForDraft(
    session.organizationId,
    draftId,
  ).catch(() => null);
  // Auto-recover al caricamento: se il job è ancora in "queued" o
  // "in_progress" e ha piu' di 30s di vita, polla fal al volo. Serve
  // perche' sul piano Hobby il cron gira solo 1 volta al giorno, e il
  // webhook potrebbe non essere arrivato (env non configurate).
  // completeFalVideoJob è idempotente e carica il job con filtro tenant
  // null MA il job appena letto appartiene gia' alla org della sessione.
  if (
    pendingVideoJob &&
    (pendingVideoJob.status === "queued" || pendingVideoJob.status === "in_progress") &&
    // eslint-disable-next-line react-hooks/purity
    Date.now() - new Date(pendingVideoJob.createdAt).getTime() > 30_000
  ) {
    const pendingJobId = pendingVideoJob.id;
    try {
      await completeFalVideoJob(pendingJobId);
      // Ri-fetch: status aggiornato (se è passato a succeeded, la bozza
      // potrebbe avere un nuovo media allegato). Idempotente.
      pendingVideoJob = await getLatestFalVideoJobForDraft(
        session.organizationId,
        draftId,
      ).catch(() => null);
    } catch (err) {
      console.warn("[draft] auto-recover fal video failed", {
        jobId: pendingJobId,
        err: err instanceof Error ? err.message : String(err),
      });
    }
  }

  const [currentAsset, brand] = await Promise.all([
    draft.mediaAssetId
      ? getMediaAssetById(session.organizationId, draft.mediaAssetId)
      : Promise.resolve(null),
    getBrandBySlug(session.organizationId, slug),
  ]);
  // Server component: Date.now() è accettabile a render-time (il valore
  // viene cristallizzato nel render SSR, l'utente vedra' lo stesso valore
  // fino al prossimo page load).
  // eslint-disable-next-line react-hooks/purity
  const nowMs = Date.now();
  const pendingVideoJobAgeMinutes = pendingVideoJob
    ? Math.floor((nowMs - new Date(pendingVideoJob.createdAt).getTime()) / 60000)
    : 0;
  const availableAssets = brand
    ? await listMediaAssetsByBrand(session.organizationId, brand.id, 200)
    : [];
  const availableTemplates = listTemplatesForBrand(slug);
  // Creatomate templates: se la tabella brand_creatomate_templates non è
  // ancora stata applicata in produzione (migration 20261124000005) la
  // query fallisce. Degrada a lista vuota invece di esplodere l'intera
  // pagina: la sezione "Crea visual" nel picker resta disattivata finché
  // non arrivano i template. Lo stesso vale per qualsiasi errore transiente
  // della tabella Creatomate.
  let creatomateTemplates: Awaited<ReturnType<typeof listBrandTemplates>> = [];
  if (brand) {
    try {
      creatomateTemplates = await listBrandTemplates(session.organizationId, brand.id, true);
    } catch (err) {
      console.warn("[contenuti draft] listBrandTemplates failed, degraded to []", {
        brandId: brand.id,
        err: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <header className="space-y-2">
        <Link
          href={`/contenuti/${slug}`}
          className="inline-flex items-center gap-1 text-sm text-text-muted hover:text-primary"
        >
          <ArrowLeft className="h-3.5 w-3.5" /> Contenuti
        </Link>
        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge status={draft.status} publishErrorCode={draft.publishErrorCode} />
          {brand?.testModeEnabled && (
            <span
              className="inline-flex items-center rounded-full border-2 border-amber-500 bg-amber-400 px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-widest text-amber-950"
              title="Modalità test attiva per questo marchio: le pubblicazioni Facebook sono con published=false, Instagram simulato."
            >
              TEST
            </span>
          )}
        </div>
      </header>

      {/* ANTEPRIMA del post (in alto, prominente) — simula la card social */}
      {brand && (
        <section className="overflow-hidden rounded-xl border-2 border-border bg-white shadow-sm dark:bg-surface">
          <div className="flex items-center gap-3 border-b border-border px-4 py-3">
            <BrandLogo logoUrl={brand.logoUrl} name={brand.displayName} size="md" rounded="full" />
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-semibold text-text">{brand.displayName}</div>
              <div className="text-[11px] text-text-muted">
                {draft.publishedAt ? (
                  <>Pubblicato il {formatDateTime(draft.publishedAt)}</>
                ) : draft.scheduledAt ? (
                  <>Programmato per il {formatDateTime(draft.scheduledAt)}</>
                ) : (
                  <>Anteprima &middot; non ancora pubblicato</>
                )}
              </div>
            </div>
          </div>
          {currentAsset && currentAsset.contentType.startsWith("image/") && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={currentAsset.signedUrl}
              alt="Anteprima immagine allegata"
              className="h-auto w-full max-h-[480px] object-contain bg-surface-muted"
            />
          )}
          {currentAsset && currentAsset.contentType.startsWith("video/") && (
            <video
              src={currentAsset.signedUrl}
              controls
              className="h-auto w-full max-h-[480px] bg-black"
            />
          )}
          <div className="whitespace-pre-wrap px-4 py-3 text-sm font-sans text-text">
            {draft.generatedText}
          </div>
        </section>
      )}

      {/* Blocco AV: pannello Facebook subito sotto l'anteprima (azioni vicine
          al contenuto a cui si riferiscono: Pubblica ora, Vedi su FB, Elimina,
          Sponsorizza). Prima stava 1800px piu' in basso. */}
      {brand && (
        <FacebookPublishPanel
          draftId={draft.id}
          status={draft.status}
          brandDisplayName={brand.displayName}
          brandTestMode={brand.testModeEnabled}
          facebookConnected={facebookConnected}
          instagramConnected={instagramConnected}
          instagramPublishEnabled={brand.instagramPublishEnabled}
          adAccountLinked={adAccountLinked}
          metaAdsBrandEnabled={metaAdsBrandEnabled}
          metaAppLiveMode={metaAppLiveMode}
          metaAdsGlobalStop={metaAdsGlobalStop}
          publishedPlatformPostId={draft.publishedPlatformPostId}
          publishedPermalinkUrl={draft.publishedPermalinkUrl}
          publishErrorCode={draft.publishErrorCode}
          publishErrorMessage={draft.publishErrorMessage}
          publishedInTest={draft.publishedInTest}
        />
      )}

      {/* Modifica testo / topic label (quando sbloccato) */}
      <Card>
        <CardHeader>
          <CardTitle className="font-serif text-lg">Modifica testo e argomento</CardTitle>
        </CardHeader>
        <CardContent>
          <DraftTextEditor
            draftId={draft.id}
            currentText={draft.generatedText}
            disabled={draft.status !== "draft"}
          />
          <div className="mt-4">
            <TopicLabelEditor
              draftId={draft.id}
              currentLabel={draft.topicLabel}
              disabled={draft.status === "published" || draft.status === "rejected"}
              brandSlug={slug}
            />
          </div>
        </CardContent>
      </Card>

      {/* Richiesta all'AI (prompt originale) — piccolo, collassabile */}
      <details className="rounded-lg border border-border bg-surface-muted/40 p-3 text-sm">
        <summary className="cursor-pointer text-xs font-medium uppercase tracking-wide text-text-muted">
          Richiesta all&apos;AI
        </summary>
        <div className="mt-2 whitespace-pre-wrap text-text">{draft.themeInput}</div>
      </details>

      {/* Dettagli tecnici — collassabile, chiuso di default */}
      <details className="rounded-lg border border-border bg-surface-muted/40 p-3 text-sm">
        <summary className="cursor-pointer text-xs font-medium uppercase tracking-wide text-text-muted">
          Dettagli tecnici
        </summary>
        <div className="mt-2 flex flex-wrap gap-2 text-xs text-text-muted">
          <Badge variant="outline">Modello: {draft.modelUsed}</Badge>
          <Badge variant="outline">
            Tokens: {draft.tokensIn}&rarr;{draft.tokensOut}
          </Badge>
          <Badge variant="outline">Costo: ${draft.costUsd.toFixed(4)}</Badge>
          <Badge variant="outline">Latenza: {draft.latencyMs}ms</Badge>
          <Badge variant="outline">Prompt: {draft.promptVersion}</Badge>
          <Badge variant="outline">Generato il: {formatDateTime(draft.createdAt)}</Badge>
        </div>
      </details>

      {/* Suggerimenti SEO organica (analizer euristico, zero AI) */}
      <SeoHintsCard text={draft.generatedText} />

      {/* Anteprima link tracciati (compare solo se il testo contiene URL) */}
      <UtmPreviewCard text={draft.generatedText} brandSlug={slug} draftId={draft.id} />

      {/* Badge stato video AI in corso: visibile anche dopo reload. */}
      {pendingVideoJob &&
        (pendingVideoJob.status === "queued" || pendingVideoJob.status === "in_progress") && (
          <div className="rounded-lg border border-primary/30 bg-primary/5 p-3 text-sm text-primary">
            <div className="flex items-center gap-2 font-medium">
              <span className="inline-block h-2 w-2 animate-pulse rounded-full bg-primary" />
              Video AI in elaborazione (da {pendingVideoJobAgeMinutes} min). Verrà allegato
              automaticamente quando pronto; puoi chiudere la pagina.
            </div>
          </div>
        )}
      {pendingVideoJob && pendingVideoJob.status === "failed" && !currentAsset && (
        <div className="rounded-lg border border-danger/30 bg-danger/10 p-3 text-sm text-danger">
          Video AI fallito: {pendingVideoJob.errorMessage ?? "errore sconosciuto"}. Riprova dal
          picker.
        </div>
      )}

      {/* Blocco AM: pannello pubblicazione di test (brand.testModeEnabled). */}
      {brand?.testModeEnabled && (
        <TestPublishPanel
          draftId={draft.id}
          brandDisplayName={brand.displayName}
          initialTestPosts={testPosts}
        />
      )}

      {/* FacebookPublishPanel spostato sotto l'anteprima (vedi Blocco AV) */}

      {/* +: media picker (non su rejected/published) */}
      {draft.status !== "rejected" && draft.status !== "published" && (
        <DraftMediaPicker
          draftId={draft.id}
          brandSlug={slug}
          brandId={brand?.id ?? ""}
          currentAsset={currentAsset}
          availableAssets={availableAssets}
          availableTemplates={availableTemplates}
          creatomateTemplates={creatomateTemplates}
          draftContext={{
            topicLabel: draft.topicLabel,
            generatedText: draft.generatedText,
            themeInput: draft.themeInput,
          }}
          {...(brand && {
            brandMeta: {
              logoUrl: brand.logoUrl,
              address: brand.address,
              phone: brand.phone,
            },
          })}
        />
      )}

      {/* Anteprima per canale ( font brand applicato) */}
      {brand && (
        <ChannelPreviews
          brandDisplayName={brand.displayName}
          brandLogoUrl={brand.logoUrl}
          brandFontFamily={brand.fontFamily}
          text={draft.generatedText}
          imageUrl={currentAsset?.signedUrl ?? null}
          isVideo={currentAsset?.contentType?.startsWith("video/") ?? false}
        />
      )}
      {/* Su published: mostra media (img o video) read-only */}
      {draft.status === "published" && currentAsset && (
        <div className="rounded-lg border border-border bg-surface p-4">
          <h3 className="mb-2 text-sm font-medium text-text">Media pubblicato</h3>
          {currentAsset.contentType?.startsWith("video/") ? (
            // Video allegato pubblicato: audio attivo (Veo 3.1 lo produce nativamente).
            <video
              src={currentAsset.signedUrl}
              controls
              playsInline
              preload="metadata"
              className="max-h-64 rounded-md border border-border object-contain"
            />
          ) : (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={currentAsset.signedUrl}
              alt={currentAsset.caption || "media"}
              className="max-h-64 rounded-md border border-border object-contain"
            />
          )}
        </div>
      )}

      {draft.status === "draft" && (
        <div className="flex flex-col gap-4 sm:flex-row">
          <form
            action={approveContentDraft.bind(null, draft.id, draft.generatedText)}
            className="flex-1"
          >
            <Button type="submit" className="w-full bg-success text-white hover:bg-success/90">
              <Check className="mr-2 h-4 w-4" /> Approva
            </Button>
          </form>

          <RejectDraftForm draftId={draft.id} />
        </div>
      )}

      {draft.status === "approved" && <ScheduleDraftForm draftId={draft.id} />}

      {draft.status === "scheduled" && draft.scheduledAt && (
        <div className="space-y-3">
          <div className="rounded-lg border border-primary/30 bg-primary/5 p-4 text-sm">
            <strong>Programmato</strong> per {formatDateTime(draft.scheduledAt)}.
            {!facebookConnected ? (
              <>
                {" "}Pagina Facebook non collegata: la pubblicazione automatica non partir&agrave;.
                Collega la Pagina in Impostazioni &rarr; Account social, oppure segna la bozza
                come pubblicata manualmente.
              </>
            ) : !brand?.autoPublishFacebookEnabled ? (
              <>
                {" "}Pubblicazione automatica <strong>SPENTA</strong> per questo marchio: il
                cron esterno NON pubblicher&agrave; da solo. Accendila in{" "}
                <a href="/impostazioni/pubblicazione-automatica" className="underline">
                  Impostazioni &rarr; Pubblicazione automatica
                </a>
                , oppure usa &quot;Pubblica ora&quot; nel riquadro Facebook qui sotto.
              </>
            ) : (
              <>
                {" "}Pubblicazione automatica accesa: il cron esterno (ogni 5 minuti) pubblica
                le bozze del marchio con orario entro gli ultimi 30 minuti. Se la data &egrave;
                scaduta da pi&ugrave; di 30 minuti, la bozza <strong>non</strong> partir&agrave;
                &mdash; riprogrammala a mano.
              </>
            )}
          </div>
          <div className="flex flex-col gap-2 sm:flex-row">
            <form action={unscheduleContentDraft.bind(null, draft.id)} className="flex-1">
              <Button type="submit" variant="outline" className="w-full">
                Annulla programmazione
              </Button>
            </form>
            <form action={markContentDraftPublished.bind(null, draft.id)} className="flex-1">
              <Button type="submit" variant="outline" className="w-full">
                <Check className="mr-2 h-4 w-4" /> Segna manualmente pubblicato
              </Button>
            </form>
          </div>
        </div>
      )}

      {draft.status === "approved" && draft.approvedAt && (
        <div className="rounded-lg border border-success/30 bg-success/10 p-3 text-xs text-text-muted">
          Approvato il {formatDateTime(draft.approvedAt)}. Programmalo con il form sopra per farlo
          apparire nel calendario editoriale.
        </div>
      )}

      {draft.status === "published" && draft.publishedAt && (
        <div className="rounded-lg border border-text-muted/30 bg-text-muted/10 p-4 text-sm">
          <strong>Pubblicato</strong> il {formatDateTime(draft.publishedAt)}
          {draft.publishErrorCode === "MANUAL_REMOVED" ? (
            <>
              {" "}
              &middot; <strong>rimosso manualmente da Facebook</strong>
              {draft.manuallyRemovedAt && (
                // Blocco AV: mostriamo solo la DATA perche' l'ora di rimozione
                // non e' affidabile (popolata retroattivamente con 00:00 UTC).
                <>
                  {" "}
                  il{" "}
                  {new Date(draft.manuallyRemovedAt).toLocaleDateString("it-IT", {
                    day: "2-digit",
                    month: "short",
                    year: "numeric",
                  })}
                </>
              )}
              .
            </>
          ) : (
            <>. Nessuna altra azione disponibile su questo contenuto.</>
          )}
        </div>
      )}

      {draft.status === "rejected" && draft.rejectedAt && (
        <div className="rounded-lg border border-danger/30 bg-danger/10 p-4 text-sm">
          <div>
            <strong>Rifiutato</strong> il {formatDateTime(draft.rejectedAt)}.
          </div>
          <div className="mt-2">
            <strong>Motivo:</strong> {draft.rejectionReason}
          </div>
        </div>
      )}

      {/* Richiesta materiali (foto/video). Non mostrato su rejected/published. */}
      {draft.status !== "rejected" && draft.status !== "published" && (
        <div className="border-t border-border pt-4">
          <MaterialRequestForm draftId={draft.id} />
        </div>
      )}
    </div>
  );
}
