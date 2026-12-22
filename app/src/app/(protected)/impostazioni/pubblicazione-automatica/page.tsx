// /impostazioni/pubblicazione-automatica — Interruttore cron per marchio
// + lista "In uscita" (tutte scheduled non ancora pubblicate) + lista
// "Scaduti da riprogrammare" (scheduled_at < now - 30 min).
//
// Blocco AR dopo incidente 22/12 12:01: il cron ha pubblicato 3 bozze
// scadute da mesi (incluso dati seed) perche' l'interruttore mancava
// e la finestra "due" era illimitata sul passato. Ora:
//   - interruttore per marchio OFF di default (RF-13.2 principle)
//   - window del cron: [now-30min, now] + is_seed=false + approved_at NOT NULL
//   - bozze piu' vecchie di 30min vanno MANUALMENTE riprogrammate

import Link from "next/link";
import { getSessionOrRedirect } from "@/lib/auth/session";
import { requireCapability } from "@/lib/auth/permissions";
import { listBrands } from "@/modules/m02-brand/public";
import {
  listScheduledForPreview,
  listScheduledOverdue,
} from "@/modules/m03-editorial/public";
import { PublicationAutomationClient } from "./publication-automation-client";

export const metadata = { title: "Pubblicazione automatica — Impostazioni" };

export default async function PublicationAutomationPage() {
  const session = await getSessionOrRedirect();
  // Owner-only come tutte le decisioni di advertising/publishing automation.
  requireCapability(session, "advertising.toggle");

  const [brands, inUscita, scaduti] = await Promise.all([
    listBrands(session.organizationId, "active"),
    listScheduledForPreview(session.organizationId),
    listScheduledOverdue(session.organizationId),
  ]);

  // Mappa brandId → displayName per le liste.
  const brandMap = new Map(brands.map((b) => [b.id, b]));

  return (
    <div className="mx-auto max-w-3xl space-y-6 p-6">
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
          Pubblicazione automatica
        </h1>
        <p className="mt-1 text-sm text-text-muted">
          Un cron esterno (cron-job.org) chiama <code>/api/cron/publish</code> ogni 5
          minuti. Pubblica <strong>solo</strong> bozze del marchio con interruttore
          acceso, approvate, con <code>scheduled_at</code> compreso tra <em>adesso − 30
          minuti</em> e <em>adesso</em>, non marcate come seed. Bozze fuori finestra vanno
          riprogrammate a mano dalla sezione &quot;Scaduti&quot; qui sotto.
        </p>
      </header>

      <PublicationAutomationClient
        brands={brands.map((b) => ({
          id: b.id,
          slug: b.slug,
          displayName: b.displayName,
          color: b.color,
          autoPublishFacebookEnabled: b.autoPublishFacebookEnabled,
        }))}
        inUscita={inUscita.map((d) => {
          const brand = brandMap.get(d.brandId);
          return {
            id: d.id,
            brandSlug: brand?.slug ?? "",
            brandDisplayName: brand?.displayName ?? "?",
            brandColor: brand?.color ?? "#999",
            themeInput: d.themeInput,
            scheduledAt: d.scheduledAt,
            isSeed: d.isSeed,
            brandAutoPublishEnabled: d.brandAutoPublishEnabled,
          };
        })}
        scaduti={scaduti.map((d) => {
          const brand = brandMap.get(d.brandId);
          return {
            id: d.id,
            brandSlug: brand?.slug ?? "",
            brandDisplayName: brand?.displayName ?? "?",
            brandColor: brand?.color ?? "#999",
            themeInput: d.themeInput,
            scheduledAt: d.scheduledAt,
            isSeed: d.isSeed,
          };
        })}
      />
    </div>
  );
}
