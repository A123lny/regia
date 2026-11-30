// Campagne: predisposizione invii cross-canale.

import type { Metadata } from "next";
import { notFound } from "next/navigation";

export const metadata: Metadata = { title: "Campagne" };
import { Megaphone } from "lucide-react";
import { getSessionOrRedirect } from "@/lib/auth/session";
import { hasCapability } from "@/lib/auth/permissions";
import { listCampaigns, listSegments } from "@/modules/m07-outreach/public";
import { listBrands } from "@/modules/m02-brand/public";
import { listContentDraftsByStatus } from "@/modules/m03-editorial/public";
import { HelpButton } from "@/components/help/help-button";
import { getBrandFilterId } from "@/lib/ui/brand-filter";
import { CampaignsClient } from "./campaigns-client";

export default async function CampagnePage({
  searchParams,
}: {
  searchParams: Promise<{ marchio?: string }>;
}) {
  const session = await getSessionOrRedirect();
  if (!hasCapability(session.role, "campaign.read")) notFound();

  const params = await searchParams;
  const brandId = (await getBrandFilterId(session.organizationId, params)) ?? undefined;

  const [campaigns, segments, brands, approvedDrafts] = await Promise.all([
    listCampaigns(session.organizationId, brandId),
    listSegments(session.organizationId, false, brandId),
    listBrands(session.organizationId, "active"),
    listContentDraftsByStatus(session.organizationId, "approved", 100, brandId),
  ]);

  const canCrud = hasCapability(session.role, "campaign.crud");
  const canMarkSent = hasCapability(session.role, "campaign.mark_sent");

  return (
    <div className="space-y-6">
      <header>
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <Megaphone className="h-7 w-7 text-primary" />
            <h1
              className="text-3xl font-extrabold uppercase tracking-[0.04em] text-text"
              style={{ fontFamily: "var(--font-bricolage)" }}
            >
              Campagne
            </h1>
          </div>
          <HelpButton pageKey="campagne" />
        </div>
        <p className="mt-1 text-sm text-text-muted">
          Predisposizione invii cross-canale. La campagna resta
          &quot;bozza&quot;/&quot;programmata&quot; finché l&apos;invio automatico non è attivo;
          l&apos;Owner marca l&apos;invio effettivo qui riportando gli esiti. Vincolo: mai autonomo
          su primi contatti a pubblici nuovi.
        </p>
      </header>

      <CampaignsClient
        campaigns={campaigns}
        segments={segments}
        brands={brands.map((b) => ({
          id: b.id,
          slug: b.slug,
          displayName: b.displayName,
          color: b.color,
        }))}
        approvedDrafts={approvedDrafts.map((d) => ({
          id: d.id,
          brandId: d.brandId,
          brandSlug: d.brandSlug,
          themeInput: d.themeInput,
        }))}
        canCrud={canCrud}
        canMarkSent={canMarkSent}
      />
    </div>
  );
}
