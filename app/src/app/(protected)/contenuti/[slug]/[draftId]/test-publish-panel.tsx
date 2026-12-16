"use client";

// Pannello "Modalità test pubblicazione" nel dettaglio bozza.
// Visibile solo se il brand ha testModeEnabled = true.
//
// Azioni:
//  - "Pubblica in test (FB con published=false + IG simulato)"
//  - lista dei post di test attivi per questa bozza con:
//    - platform + ID post FB (link a facebook.com/{id}) oppure "simulato"
//    - timestamp
//    - "Elimina post di test" (cancella da FB via Graph, soft-delete locale)
//
// Blocco AM.

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Send, Trash2, Check, X, AlertCircle } from "lucide-react";
import type { MetaTestPost } from "@/modules/m02-brand/public";
import {
  publishDraftInTestModeAction,
  deleteMetaTestPostAction,
  type PublishTestResult,
} from "./test-publish-actions";

type Props = {
  draftId: string;
  brandDisplayName: string;
  initialTestPosts: MetaTestPost[];
};

export function TestPublishPanel({ draftId, brandDisplayName, initialTestPosts }: Props) {
  const router = useRouter();
  const [posts, setPosts] = useState<MetaTestPost[]>(initialTestPosts);
  const [lastResult, setLastResult] = useState<PublishTestResult | null>(null);
  const [perPostState, setPerPostState] = useState<Record<string, string>>({});
  const [pending, startTransition] = useTransition();

  function publish() {
    setLastResult(null);
    startTransition(async () => {
      const r = await publishDraftInTestModeAction({ draftId });
      setLastResult(r);
      router.refresh();
    });
  }

  function deletePost(id: string) {
    setPerPostState((s) => ({ ...s, [id]: "⏳ cancello…" }));
    startTransition(async () => {
      const r = await deleteMetaTestPostAction({ testPostId: id });
      if (r.ok) {
        setPosts((p) => p.filter((x) => x.id !== id));
        setPerPostState((s) => ({
          ...s,
          [id]: r.deletedOnMeta ? "✓ cancellato da Facebook" : "✓ rimosso",
        }));
      } else {
        setPerPostState((s) => ({ ...s, [id]: `✗ ${r.error.slice(0, 120)}` }));
      }
    });
  }

  return (
    <div className="rounded-lg border-2 border-amber-400/50 bg-amber-50/50 p-4 dark:bg-amber-500/5">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-sm font-semibold text-amber-900 dark:text-amber-200">
          <span className="rounded-full bg-amber-400 px-2 py-0.5 text-[10px] font-bold uppercase tracking-widest text-amber-950">
            TEST
          </span>
          Pubblicazione di prova — {brandDisplayName}
        </h3>
        <button
          type="button"
          onClick={publish}
          disabled={pending}
          className="inline-flex items-center gap-1.5 rounded-md bg-amber-500 px-3 py-1.5 text-xs font-medium text-amber-950 hover:bg-amber-400 disabled:opacity-50"
        >
          {pending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
          Pubblica in test
        </button>
      </div>

      <p className="mb-3 text-[11px] text-amber-900/80 dark:text-amber-200/70">
        Facebook: post con <code>published=false</code>, visibile solo agli admin della Pagina
        in Strumenti di pubblicazione → Post non pubblicati. Instagram: nessuna chiamata Graph,
        solo log. Il pulsante &quot;Elimina post di test&quot; cancella da Facebook via Graph API.
      </p>

      {/* Esito ultima pubblicazione */}
      {lastResult && (
        <div className="mb-3 space-y-1">
          {/* Facebook */}
          {lastResult.facebook.attempted && lastResult.facebook.ok && (
            <div className="flex items-start gap-2 rounded-md border border-success/30 bg-success/10 px-3 py-2 text-xs text-success">
              <Check className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <div>
                <strong>Facebook:</strong> post creato (unpublished). ID{" "}
                <code>{lastResult.facebook.postId}</code>
              </div>
            </div>
          )}
          {lastResult.facebook.attempted && !lastResult.facebook.ok && (
            <div className="flex items-start gap-2 rounded-md border border-danger/30 bg-danger/10 px-3 py-2 text-xs text-danger">
              <X className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <div>
                <strong>Facebook rifiutato:</strong>{" "}
                {lastResult.facebook.errorCode !== null && (
                  <code>[{lastResult.facebook.errorCode}] </code>
                )}
                {lastResult.facebook.errorMessage}
              </div>
            </div>
          )}
          {!lastResult.facebook.attempted && (
            <div className="flex items-start gap-2 rounded-md border border-text-muted/30 bg-surface-muted px-3 py-2 text-xs text-text-muted">
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <div>
                <strong>Facebook:</strong> non inviato. {lastResult.facebook.reason}
              </div>
            </div>
          )}
          {/* Instagram */}
          {lastResult.instagram.attempted && lastResult.instagram.ok && (
            <div className="flex items-start gap-2 rounded-md border border-primary/30 bg-primary/10 px-3 py-2 text-xs text-primary">
              <Check className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <div>
                <strong>Instagram:</strong> simulato (nessun post reale, Instagram non supporta
                <code> published=false</code>).
              </div>
            </div>
          )}
          {!lastResult.instagram.attempted && (
            <div className="flex items-start gap-2 rounded-md border border-text-muted/30 bg-surface-muted px-3 py-2 text-xs text-text-muted">
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <div>
                <strong>Instagram:</strong> non inviato. {lastResult.instagram.reason}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Lista post di test attivi */}
      {posts.length === 0 ? (
        <p className="text-[11px] italic text-text-muted">Nessun post di test attivo per questa bozza.</p>
      ) : (
        <ul className="space-y-1.5">
          {posts.map((p) => {
            const isFb = p.platform === "facebook";
            const fbUrl = isFb && p.platformPostId
              ? `https://www.facebook.com/${encodeURIComponent(p.platformPostId)}`
              : null;
            return (
              <li
                key={p.id}
                className="flex items-start justify-between gap-2 rounded-md border border-border bg-surface p-2 text-xs"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 font-medium text-text">
                    <span
                      className="inline-block h-3 w-3 shrink-0 rounded-full"
                      style={{ backgroundColor: isFb ? "#1877F2" : "#E1306C" }}
                      aria-hidden="true"
                    />
                    <span className="text-[10px] uppercase tracking-wider text-text-muted">
                      {isFb ? "FB" : "IG"}
                    </span>
                    {p.simulated ? (
                      <span className="italic text-text-muted">
                        {isFb ? "Facebook" : "Instagram"} (simulato)
                      </span>
                    ) : fbUrl ? (
                      <a
                        href={fbUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="underline hover:text-primary"
                      >
                        Vedi su Facebook (admin only)
                      </a>
                    ) : (
                      <code className="text-[10px] text-text-muted">
                        {p.platformPostId ?? "—"}
                      </code>
                    )}
                    <span className="text-[10px] text-text-muted">
                      {new Date(p.createdAt).toLocaleString("it-IT")}
                    </span>
                  </div>
                  {p.captionPreview && (
                    <div className="mt-0.5 truncate text-[11px] text-text-muted">
                      {p.captionPreview}
                    </div>
                  )}
                  {perPostState[p.id] && (
                    <div className="mt-0.5 text-[10px]">{perPostState[p.id]}</div>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => deletePost(p.id)}
                  disabled={pending}
                  className="inline-flex items-center gap-1 rounded-md border border-danger/40 bg-danger/5 px-2 py-0.5 text-[10px] font-medium text-danger hover:bg-danger/10 disabled:opacity-50"
                >
                  <Trash2 className="h-3 w-3" />
                  Elimina
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
