import type { Metadata } from "next";

export const metadata: Metadata = { title: "Provider media" };

// Provider media esterna — pagina Owner-only.
// Registrazione fornitori di generazione media (immagini/video) con ToS/diritti
// verificati UNA VOLTA alla registrazione. Non è un controllo che si ripete a
// ogni generazione: è una condizione di ammissione del fornitore.
//
// usa solo template interni. Questa pagina diventa pratica
// quando colleghiamo un provider reale (fal.ai FLUX, Replicate, DALL-E, ecc.).

import Link from "next/link";
import { Shield } from "lucide-react";
import { getSessionOrRedirect } from "@/lib/auth/session";
import { hasCapability } from "@/lib/auth/permissions";
import { listMediaProviders } from "@/modules/m04-media/public";
import { HelpButton } from "@/components/help/help-button";
import { ProvidersClient } from "./providers-client";

export default async function ProviderMediaPage() {
  const session = await getSessionOrRedirect();
  if (!hasCapability(session.role, "media_providers.read")) {
    return (
      <div className="p-8 text-sm text-text-muted">
        I provider di generazione media sono una materia di compliance (ToS + diritti) accessibile
        solo al Proprietario.
      </div>
    );
  }

  const canManage = hasCapability(session.role, "media_providers.manage");
  const providers = await listMediaProviders(session.organizationId, true);

  return (
    <main className="space-y-6 p-6">
      <header>
        <div className="flex items-start justify-between gap-3">
          <nav className="text-xs text-text-muted">
            <Link href="/impostazioni" className="underline">
              Impostazioni
            </Link>{" "}
            / Provider media
          </nav>
          <HelpButton pageKey="provider-media" />
        </div>
        <div className="mt-1 flex items-start gap-3">
          <Shield className="mt-1 h-7 w-7 text-primary" />
          <div>
            <h1
              className="text-3xl font-extrabold uppercase tracking-[0.04em] text-text"
              style={{ fontFamily: "var(--font-bricolage)" }}
            >
              Fornitori di generazione media
            </h1>
            <p className="mt-1 text-sm text-text-muted">
              {" "}
              · Fornitori AI per immagini/video (es. fal.ai FLUX, Replicate, DALL-E). ToS, detentore
              dei diritti e usi ammessi vengono verificati <strong>una volta</strong> alla
              registrazione del fornitore e tracciati qui per audit. usa solo template interni:
              questa sezione precede l&apos;integrazione dei provider reali.
            </p>
          </div>
        </div>
      </header>

      <ProvidersClient providers={providers} canManage={canManage} />

      <section className="rounded-lg border border-border bg-surface-muted p-4 text-xs text-text-muted">
        <strong>Perché non è un controllo da fare a ogni generazione:</strong> i T&amp;C di un
        provider cambiano raramente, e il modello non deve decidere a run-time se un uso è ammesso
        (il codice dispone). La verifica avviene qui, una volta, con un umano. Il codice di
        generazione poi legge solo &laquo;c&apos;è almeno un provider attivo per l&apos;uso
        richiesto?&raquo; e si ferma se la risposta è no.
      </section>
    </main>
  );
}
