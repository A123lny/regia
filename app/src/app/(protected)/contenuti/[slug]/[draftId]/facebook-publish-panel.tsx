"use client";

// Pannello Facebook: "Pubblica ora" + stato post + link + "Elimina da Facebook".
// Visibile se la bozza è approved/scheduled (per pubblicare) oppure se ha
// già un published_platform_post_id (per gestire test post).

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Send, Trash2, ExternalLink, AlertCircle, Check, Link2 } from "lucide-react";
import {
  publishDraftToFacebookNowAction,
  deleteFacebookPostOfDraftAction,
  linkDraftToExistingFacebookPostAction,
  type FacebookPublishResult,
} from "./facebook-publish-actions";

type Props = {
  draftId: string;
  status: string;
  brandDisplayName: string;
  brandTestMode: boolean;
  facebookConnected: boolean;
  instagramConnected: boolean;
  instagramPublishEnabled: boolean;
  publishedPlatformPostId: string | null;
  publishedPermalinkUrl: string | null;
  publishErrorCode: string | null;
  publishErrorMessage: string | null;
  publishedInTest: boolean;
  // Blocco AS D: info per bottone "Sponsorizza" sempre visibile sui published.
  adAccountLinked: boolean;
  metaAdsBrandEnabled: boolean;
  metaAppLiveMode: boolean;
  metaAdsGlobalStop: boolean;
};

export function FacebookPublishPanel(props: Props) {
  const router = useRouter();
  const [lastResult, setLastResult] = useState<FacebookPublishResult | null>(null);
  const [deleteStatus, setDeleteStatus] = useState<string | null>(null);
  const [linkInput, setLinkInput] = useState("");
  const [linkStatus, setLinkStatus] = useState<string | null>(null);
  const [showLinkForm, setShowLinkForm] = useState(false);
  const [pending, startTransition] = useTransition();

  const canPublish =
    (props.status === "approved" || props.status === "scheduled") &&
    props.facebookConnected;
  const hasPublished = !!props.publishedPlatformPostId;
  // Mostra il recovery link se c'e' un errore di pubblicazione e non abbiamo
  // ancora salvato un post_id: possibile Meta OK + save fallito.
  const canRecover =
    !hasPublished &&
    !!props.publishErrorMessage &&
    props.facebookConnected &&
    (props.status === "approved" || props.status === "scheduled");

  function publish() {
    setLastResult(null);
    setDeleteStatus(null);
    setLinkStatus(null);
    startTransition(async () => {
      const r = await publishDraftToFacebookNowAction({ draftId: props.draftId });
      setLastResult(r);
      // Refresh sia su successo pieno sia su "Meta OK + save fallito": in
      // entrambi i casi lo stato DB e' cambiato (platformPostId salvato).
      if (r.ok) router.refresh();
    });
  }

  function deletePost() {
    setDeleteStatus("⏳ elimino…");
    startTransition(async () => {
      const r = await deleteFacebookPostOfDraftAction({ draftId: props.draftId });
      setDeleteStatus(r.ok ? "✓ eliminato da Facebook" : `✗ ${r.error ?? ""}`);
      if (r.ok) router.refresh();
    });
  }

  function linkExisting() {
    const cleaned = linkInput.trim();
    if (!cleaned) {
      setLinkStatus("✗ Inserisci l'URL del post Facebook o l'ID nel formato {page_id}_{status_id}.");
      return;
    }
    setLinkStatus("⏳ verifica su Meta…");
    startTransition(async () => {
      const r = await linkDraftToExistingFacebookPostAction({
        draftId: props.draftId,
        platformPostIdOrUrl: cleaned,
      });
      if (r.ok) {
        setLinkStatus("✓ collegato");
        setShowLinkForm(false);
        router.refresh();
      } else {
        setLinkStatus(`✗ ${r.error ?? ""}`);
      }
    });
  }

  if (!canPublish && !hasPublished && !props.publishErrorMessage && !canRecover) {
    // Niente da mostrare qui.
    return null;
  }

  return (
    <div
      className={`rounded-lg border p-4 ${
        props.brandTestMode
          ? "border-amber-400/50 bg-amber-50/50 dark:bg-amber-500/5"
          : "border-primary/30 bg-primary/5"
      }`}
    >
      <div className="mb-3 flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-sm font-semibold text-text">
          <span
            className="inline-block h-3 w-3 shrink-0 rounded-full"
            style={{ backgroundColor: "#1877F2" }}
            aria-hidden="true"
          />
          Facebook — {props.brandDisplayName}
          {props.brandTestMode && (
            <span className="rounded-full bg-amber-400 px-2 py-0.5 text-[10px] font-bold uppercase tracking-widest text-amber-950">
              TEST
            </span>
          )}
        </h3>
        {canPublish && (
          <button
            type="button"
            onClick={publish}
            disabled={pending}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium disabled:opacity-50 ${
              props.brandTestMode
                ? "bg-amber-500 text-amber-950 hover:bg-amber-400"
                : "bg-[#1877F2] text-white hover:bg-[#166fe5]"
            }`}
          >
            {pending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
            {props.brandTestMode ? "Pubblica in test" : "Pubblica ora"}
          </button>
        )}
      </div>

      {!props.facebookConnected && (
        <div className="mb-3 rounded-md border border-danger/30 bg-danger/10 p-2 text-xs text-danger">
          Pagina Facebook non collegata al marchio. Collegala in Impostazioni → Account social.
        </div>
      )}

      {/* Canali destinazione: cosa esce DAVVERO al clic "Pubblica ora" */}
      {props.facebookConnected && (
        <div className="mb-3 flex flex-wrap items-center gap-1.5 text-[11px] text-text-muted">
          <span>Canali destinazione:</span>
          <span
            className="inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 font-medium"
            style={{ borderColor: "#1877F2", color: "#1877F2" }}
          >
            <span className="inline-block h-1.5 w-1.5 rounded-full" style={{ backgroundColor: "#1877F2" }} />
            Facebook
          </span>
          {props.instagramPublishEnabled && props.instagramConnected ? (
            <span className="inline-flex items-center gap-1 rounded-full border border-pink-500 px-1.5 py-0.5 font-medium text-pink-700 dark:text-pink-400">
              <span className="inline-block h-1.5 w-1.5 rounded-full bg-pink-500" />
              Instagram
            </span>
          ) : props.instagramPublishEnabled && !props.instagramConnected ? (
            <span
              className="inline-flex items-center gap-1 rounded-full border border-dashed border-pink-400/60 px-1.5 py-0.5 text-pink-700/70 dark:text-pink-400/70"
              title="IG attivato per il marchio ma account non collegato"
            >
              Instagram (da collegare)
            </span>
          ) : (
            <span
              className="inline-flex items-center gap-1 rounded-full border border-dashed border-border px-1.5 py-0.5 text-text-muted/60"
              title="Attivabile in Marchi → Modifica → Pubblica anche su Instagram"
            >
              Instagram (spento)
            </span>
          )}
        </div>
      )}

      {props.brandTestMode && canPublish && (
        <p className="mb-3 text-[11px] text-amber-900/80 dark:text-amber-200/70">
          Modalità test attiva: il post sarà creato con <code>published=false</code>, visibile
          solo agli admin della Pagina in Strumenti di pubblicazione → Post non pubblicati.
          Nessuna visibilità pubblica.
        </p>
      )}

      {/* Esito ultima pubblicazione */}
      {lastResult && (
        <div className="mb-3">
          {lastResult.ok && lastResult.savedLocally ? (
            <div className="flex items-start gap-2 rounded-md border border-success/30 bg-success/10 px-3 py-2 text-xs text-success">
              <Check className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <div>
                <strong>Pubblicato{lastResult.isTest ? " (TEST)" : ""}</strong> — ID{" "}
                <code>{lastResult.platformPostId}</code>
                {lastResult.permalinkUrl && (
                  <>
                    {" · "}
                    <a
                      href={lastResult.permalinkUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="underline hover:text-text"
                    >
                      Vedi su Facebook
                    </a>
                  </>
                )}
              </div>
            </div>
          ) : lastResult.ok && !lastResult.savedLocally ? (
            <div className="flex items-start gap-2 rounded-md border border-amber-400/50 bg-amber-100/60 px-3 py-2 text-xs text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <div>
                <strong>Pubblicato su Facebook</strong>{lastResult.isTest ? " (TEST)" : ""}
                , <strong>ma salvataggio esito fallito.</strong> ID{" "}
                <code>{lastResult.platformPostId}</code>
                {lastResult.permalinkUrl && (
                  <>
                    {" · "}
                    <a
                      href={lastResult.permalinkUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="underline"
                    >
                      Vedi su Facebook
                    </a>
                  </>
                )}
                {lastResult.saveWarning && (
                  <div className="mt-1 opacity-75">Dettaglio: {lastResult.saveWarning}</div>
                )}
                <div className="mt-1 opacity-75">
                  Il post non verr&agrave; ri-pubblicato: il post_id &egrave; registrato come fallback.
                </div>
              </div>
            </div>
          ) : (
            <div className="flex items-start gap-2 rounded-md border border-danger/30 bg-danger/10 px-3 py-2 text-xs text-danger">
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <div>
                <strong>Pubblicazione rifiutata.</strong>{" "}
                {!lastResult.ok && lastResult.errorCode && <code>[{lastResult.errorCode}] </code>}
                {!lastResult.ok && lastResult.errorMessage}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Stato persistente (dal DB) */}
      {hasPublished && !lastResult && (
        <div className="mb-3 flex items-start gap-2 rounded-md border border-success/30 bg-success/10 px-3 py-2 text-xs text-success">
          <Check className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <div>
            <strong>Pubblicato{props.publishedInTest ? " in TEST" : ""}</strong> — ID{" "}
            <code>{props.publishedPlatformPostId}</code>
            {props.publishedPermalinkUrl && (
              <>
                {" · "}
                <a
                  href={props.publishedPermalinkUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-0.5 underline hover:text-text"
                >
                  Vedi su Facebook <ExternalLink className="h-3 w-3" />
                </a>
              </>
            )}
          </div>
        </div>
      )}

      {/* Blocco AS: post rimosso MANUALMENTE da Facebook (distinto da
          "pubblicazione fallita"). La bozza ha publish_error_code=MANUAL_REMOVED
          + published_platform_post_id=NULL (gia' azzerato in migrazione). */}
      {props.publishErrorCode === "MANUAL_REMOVED" && !lastResult && !hasPublished && (
        <div className="mb-3 flex items-start gap-2 rounded-md border border-text-muted/30 bg-surface-muted/60 px-3 py-2 text-xs text-text-muted">
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <div>
            <strong className="text-text">Rimosso da Facebook.</strong>{" "}
            {props.publishErrorMessage}
          </div>
        </div>
      )}

      {/* Errore persistente (non MANUAL_REMOVED) */}
      {props.publishErrorMessage &&
        props.publishErrorCode !== "MANUAL_REMOVED" &&
        !lastResult &&
        !hasPublished && (
          <div className="mb-3 flex items-start gap-2 rounded-md border border-danger/30 bg-danger/10 px-3 py-2 text-xs text-danger">
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <div>
              <strong>Ultima pubblicazione fallita.</strong>{" "}
              {props.publishErrorCode && <code>[{props.publishErrorCode}] </code>}
              {props.publishErrorMessage}
            </div>
          </div>
        )}

      {/* Recovery: Meta forse OK ma save fallito, collega a post esistente */}
      {canRecover && !lastResult && (
        <div className="mb-3 rounded-md border border-amber-400/50 bg-amber-50/70 px-3 py-2 text-xs dark:bg-amber-500/5">
          {!showLinkForm ? (
            <button
              type="button"
              onClick={() => setShowLinkForm(true)}
              className="inline-flex items-center gap-1 font-medium text-amber-900 hover:underline dark:text-amber-200"
            >
              <Link2 className="h-3 w-3" />
              Il post &egrave; uscito su Facebook? Collegalo manualmente
            </button>
          ) : (
            <div className="space-y-2">
              <div className="text-amber-900 dark:text-amber-200">
                Incolla <strong>l&apos;URL del post</strong> dalla Pagina Facebook (anche con{" "}
                <code>pfbid...</code>) <strong>oppure</strong> l&apos;ID nativo nel formato{" "}
                <code>{"{page_id}_{status_id}"}</code>. Il server cercher&agrave; il post
                tra gli ultimi 50 della Pagina.
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={linkInput}
                  onChange={(e) => setLinkInput(e.target.value)}
                  placeholder="URL del post oppure 101234_556677"
                  className="flex-1 rounded border border-amber-400/50 bg-white px-2 py-1 font-mono text-[11px] text-text dark:bg-surface"
                />
                <button
                  type="button"
                  onClick={linkExisting}
                  disabled={pending}
                  className="inline-flex items-center gap-1 rounded-md bg-amber-500 px-2.5 py-1 text-[11px] font-medium text-amber-950 hover:bg-amber-400 disabled:opacity-50"
                >
                  {pending ? <Loader2 className="h-3 w-3 animate-spin" /> : <Link2 className="h-3 w-3" />}
                  Collega
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowLinkForm(false);
                    setLinkInput("");
                    setLinkStatus(null);
                  }}
                  className="text-[11px] text-muted hover:underline"
                >
                  Annulla
                </button>
              </div>
              {linkStatus && <div className="text-[11px]">{linkStatus}</div>}
            </div>
          )}
        </div>
      )}

      {/* Elimina (solo se pubblicato) */}
      {hasPublished && (
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={deletePost}
            disabled={pending}
            className="inline-flex items-center gap-1 rounded-md border border-danger/40 bg-danger/5 px-2.5 py-1 text-[11px] font-medium text-danger hover:bg-danger/10 disabled:opacity-50"
          >
            <Trash2 className="h-3 w-3" />
            {props.publishedInTest ? "Elimina post di test da Facebook" : "Elimina post da Facebook"}
          </button>
          {deleteStatus && <span className="text-[11px]">{deleteStatus}</span>}
        </div>
      )}

      {/* Blocco AS D: bottone "Sponsorizza" sempre visibile sui post
          pubblicati non in TEST. Disabilitato con motivo quando qualcosa
          manca. NON crea campagne — il flusso vero arriva in AQ-b. */}
      {hasPublished && !props.publishedInTest && (
        <SponsorizzaButton
          adAccountLinked={props.adAccountLinked}
          metaAdsBrandEnabled={props.metaAdsBrandEnabled}
          metaAppLiveMode={props.metaAppLiveMode}
          metaAdsGlobalStop={props.metaAdsGlobalStop}
        />
      )}
    </div>
  );
}

function SponsorizzaButton(props: {
  adAccountLinked: boolean;
  metaAdsBrandEnabled: boolean;
  metaAppLiveMode: boolean;
  metaAdsGlobalStop: boolean;
}) {
  // Elenca tutti i motivi di blocco in ordine di priorita'.
  const reasons: string[] = [];
  if (!props.metaAppLiveMode) reasons.push("app Meta in Sviluppo — passala in Live");
  if (props.metaAdsGlobalStop) reasons.push("STOP globale sponsorizzazioni attivo");
  if (!props.adAccountLinked) reasons.push("account pubblicitario non collegato al marchio");
  if (!props.metaAdsBrandEnabled)
    reasons.push("interruttore Meta Ads del marchio spento (Impostazioni → Meta Ads)");
  const disabled = reasons.length > 0;
  const title = disabled ? `Non disponibile: ${reasons[0]}` : "Crea sponsorizzata su questo post";

  return (
    <div className="mt-2 flex items-start gap-2">
      <button
        type="button"
        disabled={disabled}
        title={title}
        className={`inline-flex items-center gap-1 rounded-md px-3 py-1.5 text-xs font-semibold ${
          disabled
            ? "cursor-not-allowed border border-border bg-surface-muted text-text-muted"
            : "bg-primary text-white hover:bg-primary-hover"
        }`}
        onClick={() => {
          if (!disabled) {
            alert(
              "La creazione campagne Meta Ads arriva nel prossimo giro (AQ-b). Da qui potrai scegliere budget, durata, obiettivo, zona.",
            );
          }
        }}
      >
        Sponsorizza
      </button>
      {disabled && <div className="text-[11px] text-text-muted">{reasons.join(" · ")}</div>}
    </div>
  );
}
