import type { Metadata } from "next";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { getSessionOrRedirect } from "@/lib/auth/session";

export const metadata: Metadata = { title: "Contenuti" };
import { listBrands } from "@/modules/m02-brand/public";
import { BrandChip } from "@/components/brand/brand-chip";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  listContentDraftsByStatus,
  listContentDraftsByBrand,
} from "@/modules/m03-editorial/public";
import { BrandLogo } from "@/components/brand/brand-logo";
import type { ContentDraftStatus } from "@/modules/m03-editorial/public";
import { HelpButton } from "@/components/help/help-button";
import { getBrandFilterId } from "@/lib/ui/brand-filter";

const STATUS_META: Record<
  ContentDraftStatus,
  { label: string; heading: string; subtitle: string }
> = {
  draft: {
    label: "Bozze",
    heading: "Bozze da approvare",
    subtitle: "Contenuti generati in attesa di revisione da parte dell'Owner.",
  },
  approved: {
    label: "Approvate",
    heading: "Approvate da programmare",
    subtitle: "Contenuti approvati che devi ancora inserire in calendario.",
  },
  scheduled: {
    label: "Programmate",
    heading: "In calendario",
    subtitle: "Contenuti con data di pubblicazione fissata.",
  },
  published: {
    label: "Pubblicate",
    heading: "Pubblicate",
    subtitle: "Contenuti già pubblicati. Le metriche di andamento arriveranno in un prossimo aggiornamento.",
  },
  rejected: {
    label: "Rifiutate",
    heading: "Rifiutate",
    subtitle: "Contenuti rifiutati dall'Owner.",
  },
};

const VALID_STATUS: ReadonlyArray<ContentDraftStatus> = [
  "draft",
  "approved",
  "scheduled",
  "published",
  "rejected",
];

function isValidStatus(s: string | undefined): s is ContentDraftStatus {
  return typeof s === "string" && (VALID_STATUS as readonly string[]).includes(s);
}

function formatDateTime(iso: string | null): string {
  if (!iso) return "—";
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

export default async function ContenutiIndexPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string }>;
}) {
  const session = await getSessionOrRedirect();
  const { status } = await searchParams;

  // Filtro marchio globale: cookie regia_brand (o ?marchio=).
  const brandId = (await getBrandFilterId(session.organizationId, null)) ?? undefined;

  // Modo A: filtro per stato → elenco cross-brand.
  if (isValidStatus(status)) {
    const drafts = await listContentDraftsByStatus(session.organizationId, status, 100, brandId);
    const meta = STATUS_META[status];

    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-text-muted">{meta.subtitle}</p>
          <div className="flex items-center gap-2">
            <Badge className="border border-border bg-surface-muted text-text">
              {drafts.length} risultat{drafts.length === 1 ? "o" : "i"}
            </Badge>
            <HelpButton pageKey="contenuti" />
          </div>
        </div>

        <div className="rounded-lg border border-border bg-surface">
          {drafts.length === 0 ? (
            <div className="p-10 text-center text-text-muted">
              Nessun contenuto in questo stato.
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-28">Marchio</TableHead>
                  <TableHead>Tema / anteprima</TableHead>
                  <TableHead className="w-40">
                    {status === "scheduled"
                      ? "Programmato"
                      : status === "published"
                        ? "Pubblicato"
                        : status === "approved"
                          ? "Approvato"
                          : status === "rejected"
                            ? "Rifiutato"
                            : "Creato"}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {drafts.map((d) => {
                  const dateIso =
                    status === "scheduled"
                      ? d.scheduledAt
                      : status === "published"
                        ? d.publishedAt
                        : status === "approved"
                          ? d.approvedAt
                          : status === "rejected"
                            ? d.rejectedAt
                            : d.createdAt;
                  return (
                    <TableRow key={d.id} className="cursor-pointer hover:bg-surface-muted">
                      <TableCell>
                        <BrandChip
                          slug={d.brandSlug}
                          name={d.brandDisplayName}
                          color={d.brandColor}
                        />
                      </TableCell>
                      <TableCell>
                        <Link
                          href={`/contenuti/${d.brandSlug}/${d.id}`}
                          className="block hover:text-primary"
                        >
                          <div className="font-medium">{truncate(d.themeInput, 60)}</div>
                          <div className="mt-0.5 text-xs text-text-muted">
                            {truncate(d.generatedText, 100)}
                          </div>
                        </Link>
                      </TableCell>
                      <TableCell className="text-xs text-text-muted">
                        {formatDateTime(dateIso)}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </div>
      </div>
    );
  }

  // Modo B: nessun filtro → tabella marchi attivi con numeri utili.
  // Blocco AU: prima avevamo 2 colonne duplicate (chip Marchio + Nome testuale
  // con lo stesso display_name). Ora 1 sola colonna marchio (logo + chip +
  // nome) + 3 colonne di numeri: da approvare, programmate, ultima pubblicata.
  const brands = await listBrands(session.organizationId, "active");

  const brandStats = await Promise.all(
    brands.map(async (b) => {
      // Fetch all brand drafts once; aggregate per status + ultima published_at.
      // Volumi bassi (centinaia al massimo per brand), nessun problema perf.
      const drafts = await listContentDraftsByBrand(b.id, session.organizationId, 500).catch(
        () => [] as Awaited<ReturnType<typeof listContentDraftsByBrand>>,
      );
      const toApprove = drafts.filter((d) => d.status === "draft").length;
      const scheduled = drafts.filter((d) => d.status === "scheduled").length;
      const lastPublished = drafts
        .filter((d) => d.status === "published" && d.publishedAt)
        .sort((a, bb) => (a.publishedAt! > bb.publishedAt! ? -1 : 1))[0];
      return {
        brand: b,
        toApprove,
        scheduled,
        lastPublishedAt: lastPublished?.publishedAt ?? null,
      };
    }),
  );

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-3">
        <p className="text-sm text-text-muted">
          Scegli un marchio per generare, approvare e rifiutare bozze. Il brand kit del marchio
          viene usato come contesto.
        </p>
        <HelpButton pageKey="contenuti" />
      </div>

      <div className="rounded-lg border border-border bg-surface">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Marchio</TableHead>
              <TableHead className="w-28 text-right">Da approvare</TableHead>
              <TableHead className="w-28 text-right">Programmate</TableHead>
              <TableHead className="w-44">Ultima pubblicazione</TableHead>
              <TableHead className="w-10"></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {brandStats.map(({ brand: b, toApprove, scheduled, lastPublishedAt }) => (
              <TableRow key={b.id} className="cursor-pointer hover:bg-surface-muted">
                <TableCell>
                  <Link
                    href={`/contenuti/${b.slug}`}
                    className="inline-flex items-center gap-2 hover:text-primary"
                  >
                    <BrandLogo
                      logoUrl={b.logoUrl}
                      name={b.displayName}
                      brandColor={b.color}
                      size="sm"
                      rounded="full"
                    />
                    <span className="font-medium">{b.displayName}</span>
                  </Link>
                </TableCell>
                <TableCell className="text-right text-sm">
                  {toApprove > 0 ? (
                    <Badge className="border border-amber-400/40 bg-amber-100/60 text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">
                      {toApprove}
                    </Badge>
                  ) : (
                    <span className="text-text-muted">0</span>
                  )}
                </TableCell>
                <TableCell className="text-right text-sm">
                  {scheduled > 0 ? (
                    <Badge className="border border-primary/30 bg-primary/10 text-primary">
                      {scheduled}
                    </Badge>
                  ) : (
                    <span className="text-text-muted">0</span>
                  )}
                </TableCell>
                <TableCell className="text-xs text-text-muted">
                  {lastPublishedAt ? formatDateTime(lastPublishedAt) : "—"}
                </TableCell>
                <TableCell>
                  <Link
                    href={`/contenuti/${b.slug}`}
                    aria-label={`Vai ai contenuti di ${b.displayName}`}
                  >
                    <ChevronRight className="h-4 w-4 text-text-muted" />
                  </Link>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}
