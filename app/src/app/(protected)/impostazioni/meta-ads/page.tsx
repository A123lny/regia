// /impostazioni/meta-ads — Configurazione Meta Ads (Owner-only).
//   - tetto per singola sponsorizzata (default 150 €)
//   - durata massima in giorni (cap 30, default 14)
//   - interruttore STOP globale sponsorizzate
//   - tetto MENSILE per marchio (inline qui, non piu' in Governance)
//
// NON gestisce qui: zone consentite per marchio (nel brand kit, AP-2).

import Link from "next/link";
import { getSessionOrRedirect } from "@/lib/auth/session";
import { requireCapability } from "@/lib/auth/permissions";
import {
  getAdsOrgConfig,
  listAdvertisingBudgets,
  getBrandAdAccount,
} from "@/modules/m13-governance/public";
import { listBrands, listBrandSocialAccounts } from "@/modules/m02-brand/public";
import { MetaAdsConfigClient } from "./meta-ads-config-client";
import { BrandMonthlyBudgetsClient } from "./brand-monthly-budgets-client";

export const metadata = { title: "Meta Ads — Impostazioni" };

export default async function MetaAdsSettingsPage() {
  const session = await getSessionOrRedirect();
  // L'intera pagina e' Owner-only: vista + mutazioni.
  requireCapability(session, "advertising.budgets.manage");

  const config = await getAdsOrgConfig(session.organizationId);
  const [brands, allBudgets] = await Promise.all([
    listBrands(session.organizationId, "active"),
    listAdvertisingBudgets(session.organizationId),
  ]);
  // Solo budget della categoria social_sponsored (= Meta Ads).
  const socialBudgets = allBudgets.filter((b) => b.category === "social_sponsored");

  // Per ogni brand: budget trovato o placeholder.
  // Blocco AT: aggiungiamo info sull'ad account Meta collegato (stato +
  // spend_cap) letto dalle credentials di brand_social_accounts. Il
  // spend_cap REALE va letto da Graph API /{act-id}?fields=spend_cap al
  // momento del picker/sync: qui mostriamo il valore cached (o null se
  // non ancora sincronizzato).
  const brandBudgets = await Promise.all(
    brands.map(async (brand) => {
      const b = socialBudgets.find((x) => x.brandId === brand.id);
      const [adAccount, socialAccounts] = await Promise.all([
        getBrandAdAccount(session.organizationId, brand.id).catch(() => null),
        listBrandSocialAccounts(session.organizationId, brand.id).catch(() => []),
      ]);
      const fb = socialAccounts.find((a) => a.platform === "facebook" && a.isConnected);
      const spendCapRaw = fb?.credentials?.["ad_account_spend_cap_cents"];
      const metaSpendCapCents =
        typeof spendCapRaw === "string" && /^\d+$/.test(spendCapRaw)
          ? parseInt(spendCapRaw, 10)
          : null;
      return {
        brandId: brand.id,
        brandSlug: brand.slug,
        brandDisplayName: brand.displayName,
        brandColor: brand.color,
        monthlyCapCents: b?.monthlyCapCents ?? 0,
        enabled: b?.enabled ?? false,
        monthSpentCents: b?.monthSpentCents ?? 0,
        monthEstimatedCents: b?.monthEstimatedCents ?? 0,
        remainingCents: b?.remainingCents ?? 0,
        adAccountId: adAccount?.adAccountId ?? null,
        adAccountName: adAccount?.adAccountName ?? null,
        adAccountStatus: adAccount?.accountStatus ?? null,
        adAccountHasPayment: adAccount?.hasPaymentMethod ?? null,
        metaSpendCapCents,
      };
    }),
  );

  return (
    <div className="mx-auto max-w-2xl space-y-6 p-6">
      <header>
        <Link
          href="/impostazioni"
          className="inline-block text-sm text-text-muted hover:text-text"
        >
          &larr; Impostazioni
        </Link>
        <h1
          className="mt-1 text-2xl font-extrabold uppercase tracking-[0.04em] text-text"
          style={{ fontFamily: "var(--font-bricolage)" }}
        >
          Meta Ads &mdash; Sponsorizzazioni
        </h1>
        <p className="mt-1 text-sm text-text-muted">
          Tetti di spesa (singola e mensile per marchio), durata massima, interruttore di
          arresto. Qualsiasi sponsorizzata &egrave; sempre sotto questi limiti, n&eacute;
          l&apos;AI n&eacute; il cron possono superarli.
        </p>
      </header>

      <MetaAdsConfigClient
        singleCampaignCapCents={config.singleCampaignCapCents}
        maxDurationDays={config.maxDurationDays}
        globalStopEnabled={config.globalStopEnabled}
        globalStopAt={config.globalStopAt}
        globalStopReason={config.globalStopReason}
        metaAppLiveMode={config.metaAppLiveMode}
        metaAppLiveModeUpdatedAt={config.metaAppLiveModeUpdatedAt}
      />

      <BrandMonthlyBudgetsClient brands={brandBudgets} />
    </div>
  );
}
