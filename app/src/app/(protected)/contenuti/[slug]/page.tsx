import type { Metadata } from "next";

export const metadata: Metadata = { title: "Contenuti del marchio" };

import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Sparkles, Calendar, ListChecks, Zap } from "lucide-react";
import { getSessionOrRedirect } from "@/lib/auth/session";
import { BrandChip } from "@/components/brand/brand-chip";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { listContentDraftsByBrand, listDraftsByPlanBatch } from "@/modules/m03-editorial/public";
import type { ContentDraftStatus } from "@/modules/m03-editorial/public";
import { getBrandBySlug } from "@/modules/m02-brand/public";
import { HelpButton } from "@/components/help/help-button";

function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString("it-IT", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function truncate(s: string, n: number): string {
  return s.length <= n ? s : s.slice(0, n - 1) + "…";
}

function StatusBadge({
  status,
  publishErrorCode,
}: {
  status: ContentDraftStatus;
  publishErrorCode?: string | null;
}) {
  // Blocco AS: MANUAL_REMOVED → badge "Rimosso da Facebook" al posto di "Pubblicato".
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

const PAGE_SIZE = 20;

export default async function BrandContentPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ planBatchId?: string; limit?: string }>;
}) {
  const session = await getSessionOrRedirect();

  const { slug } = await params;
  const sp = await searchParams;
  const planBatchId = sp.planBatchId;
  // "Carica altri": il parametro ?limit=N sale di PAGE_SIZE ogni click.
  // Default 20; cap 500 per sicurezza. Il totale viene calcolato caricando
  // limit+1 righe: se arrivano limit+1, c'e' ancora qualcosa da caricare.
  const requestedLimit = Math.max(PAGE_SIZE, Math.min(500, Number(sp.limit ?? PAGE_SIZE)));

  const brand = await getBrandBySlug(session.organizationId, slug);
  if (!brand) notFound();

  const brandId = brand.id;
  const brandSlug = brand.slug;
  const displayName = brand.displayName;
  const brandColor = brand.color;

  const draftsRaw = planBatchId
    ? await listDraftsByPlanBatch(session.organizationId, planBatchId)
    : await listContentDraftsByBrand(brandId, session.organizationId, requestedLimit + 1);
  const hasMore = !planBatchId && draftsRaw.length > requestedLimit;
  const drafts = hasMore ? draftsRaw.slice(0, requestedLimit) : draftsRaw;

  return (
    // overflow-x-hidden evita lo scroll orizzontale di ~40px su layout 1200px
    // causato da inline-flex di bottoni/badge che forzano min-width
    <div className="space-y-6 overflow-x-hidden">
      <header className="space-y-2">
        <Link
          href="/contenuti"
          className="inline-flex items-center gap-1 text-sm text-text-muted hover:text-primary"
        >
          <ArrowLeft className="h-3.5 w-3.5" /> Contenuti
        </Link>
        <div className="flex flex-wrap items-center justify-between gap-y-2">
          <div className="flex items-center gap-3">
            <BrandChip slug={brandSlug} name={displayName} color={brandColor} />
            <h1
              className="text-3xl font-extrabold uppercase tracking-[0.04em] text-text"
              style={{ fontFamily: "var(--font-bricolage)" }}
            >
              {displayName}
            </h1>
            {brand.testModeEnabled && (
              <span
                className="inline-flex items-center rounded-full border-2 border-amber-500 bg-amber-400 px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-widest text-amber-950"
                title="Modalità test attiva: pubblicazioni Facebook con published=false, IG simulato."
              >
                TEST
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button asChild variant="outline">
              <Link href={`/contenuti/${brandSlug}/calendario`}>
                <Calendar className="mr-2 h-4 w-4" /> Calendario
              </Link>
            </Button>
            <Button asChild variant="outline">
              <Link href={`/contenuti/${brandSlug}/piano`}>
                <ListChecks className="mr-2 h-4 w-4" /> Pianifica settimane
              </Link>
            </Button>
            <Button asChild variant="outline">
              <Link href={`/contenuti/${brandSlug}/servizio`}>
                <Zap className="mr-2 h-4 w-4" /> Avviso rapido
              </Link>
            </Button>
            <Button asChild className="bg-primary text-white hover:bg-primary-hover">
              <Link href={`/contenuti/${brandSlug}/nuovo`}>
                <Sparkles className="mr-2 h-4 w-4" /> Nuovo contenuto
              </Link>
            </Button>
            <HelpButton pageKey="contenuti" />
          </div>
        </div>
        {planBatchId && (
          <div className="rounded-md border border-primary/30 bg-primary/5 px-3 py-2 text-xs text-primary">
            Stai visualizzando le {drafts.length} bozze del piano appena generato.{" "}
            <Link href={`/contenuti/${brandSlug}`} className="underline hover:no-underline">
              Torna a tutte le bozze
            </Link>
          </div>
        )}
      </header>

      <div className="overflow-x-auto rounded-lg border border-border bg-surface">
        {drafts.length === 0 ? (
          <div className="p-8 text-center text-text-muted">
            Nessun contenuto ancora.{" "}
            <Link href={`/contenuti/${brandSlug}/nuovo`} className="text-primary hover:underline">
              Genera il primo
            </Link>
            .
          </div>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-24">Canale</TableHead>
                <TableHead>Tema / anteprima</TableHead>
                <TableHead className="w-28">Stato</TableHead>
                <TableHead className="w-24">Costo</TableHead>
                <TableHead className="w-40">Data</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {drafts.map((d) => (
                <TableRow key={d.id} className="cursor-pointer hover:bg-surface-muted">
                  <TableCell>
                    <Badge className="border border-border bg-surface-muted text-text-muted">
                      Social
                    </Badge>
                  </TableCell>
                  <TableCell>
                    <Link
                      href={`/contenuti/${brandSlug}/${d.id}`}
                      className="block hover:text-primary"
                    >
                      <div className="font-medium">{truncate(d.themeInput, 60)}</div>
                      <div className="mt-0.5 text-xs text-text-muted">
                        {truncate(d.generatedText, 100)}
                      </div>
                    </Link>
                  </TableCell>
                  <TableCell>
                    <StatusBadge status={d.status} publishErrorCode={d.publishErrorCode} />
                  </TableCell>
                  <TableCell className="text-xs text-text-muted">${d.costUsd.toFixed(4)}</TableCell>
                  <TableCell className="text-xs text-text-muted">
                    {formatDateTime(d.createdAt)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </div>

      {/* Paginazione / Carica altri: visibile solo se NON è una vista piano
          e ci sono piu' righe oltre quelle mostrate. Totale mostrato per
          trasparenza (Officina aveva 22 bozze: prima si fermava a 20). */}
      {!planBatchId && (
        <div className="flex items-center justify-between text-xs text-text-muted">
          <span>
            Mostrati {drafts.length} contenuti
            {hasMore ? " (ce ne sono altri)" : ""}.
          </span>
          {hasMore && (
            <Link
              href={`/contenuti/${brandSlug}?limit=${requestedLimit + PAGE_SIZE}`}
              className="rounded-md border border-border bg-surface px-3 py-1.5 text-sm font-medium text-text hover:border-primary/40 hover:text-primary"
            >
              Carica altri {PAGE_SIZE}
            </Link>
          )}
        </div>
      )}
    </div>
  );
}
