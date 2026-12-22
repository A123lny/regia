// /impostazioni/meta-ads — Configurazione Meta Ads (Owner-only).
// Blocco AP-1:
//   - tetto per singola sponsorizzata (default 150 €)
//   - durata massima in giorni (cap 30, default 14)
//   - interruttore STOP globale sponsorizzate
//
// NON gestisce qui: tetti MENSILI per marchio (M13 /governance) ne' zone
// consentite per marchio (AP-2: nel brand kit).

import Link from "next/link";
import { getSessionOrRedirect } from "@/lib/auth/session";
import { requireCapability } from "@/lib/auth/permissions";
import { getAdsOrgConfig } from "@/modules/m13-governance/public";
import { MetaAdsConfigClient } from "./meta-ads-config-client";

export const metadata = { title: "Meta Ads — Impostazioni" };

export default async function MetaAdsSettingsPage() {
  const session = await getSessionOrRedirect();
  // L'intera pagina e' Owner-only: vista + mutazioni.
  requireCapability(session, "advertising.budgets.manage");

  const config = await getAdsOrgConfig(session.organizationId);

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
          Tetti di spesa e interruttore di arresto per le sponsorizzazioni Meta (solo
          &quot;metti in evidenza&quot; di post gi&agrave; pubblicati). Il tetto{" "}
          <strong>mensile per marchio</strong> si configura invece in{" "}
          <Link href="/governance" className="underline hover:text-text">
            Governance &rarr; Advertising
          </Link>{" "}
          (categoria <em>Sponsorizzate social</em>, RF-13.1).
        </p>
      </header>

      <MetaAdsConfigClient
        singleCampaignCapCents={config.singleCampaignCapCents}
        maxDurationDays={config.maxDurationDays}
        globalStopEnabled={config.globalStopEnabled}
        globalStopAt={config.globalStopAt}
        globalStopReason={config.globalStopReason}
      />
    </div>
  );
}
