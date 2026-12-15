// /impostazioni/meta-connect?brandId=...
//
// Mostrato subito dopo il callback OAuth Meta. Legge dal cookie session
// la lista di Facebook Pages dell'utente, e permette di sceglierne UNA
// da associare al brand. Se la Page ha un IG Business collegato, viene
// collegato anche IG in un colpo solo.

import Link from "next/link";
import { redirect } from "next/navigation";
import { getSessionOrRedirect } from "@/lib/auth/session";
import { requireCapability } from "@/lib/auth/permissions";
import { getBrandById } from "@/modules/m02-brand/public";
import { readMetaOauthSession } from "@/lib/meta/session-cookie";
import { MetaConnectClient } from "./meta-connect-client";

export const metadata = { title: "Collega Meta" };

export default async function MetaConnectPage({
  searchParams,
}: {
  searchParams: Promise<{ brandId?: string }>;
}) {
  const session = await getSessionOrRedirect();
  requireCapability(session, "team.manage");
  const { brandId } = await searchParams;
  if (!brandId) redirect("/impostazioni?meta_err=missing_brand");

  const ses = await readMetaOauthSession();
  if (!ses) redirect("/impostazioni?meta_err=session_expired");
  if (ses.userId !== session.userId || ses.organizationId !== session.organizationId) {
    redirect("/impostazioni?meta_err=session_mismatch");
  }
  if (ses.brandId !== brandId) {
    redirect("/impostazioni?meta_err=brand_mismatch");
  }
  const brand = await getBrandById(session.organizationId, brandId);
  if (!brand) redirect("/impostazioni?meta_err=brand_not_found");

  return (
    <div className="mx-auto max-w-2xl space-y-4 p-6">
      <header>
        <h1
          className="text-2xl font-extrabold uppercase tracking-[0.04em] text-text"
          style={{ fontFamily: "var(--font-bricolage)" }}
        >
          Collega Meta a {brand.displayName}
        </h1>
        <p className="mt-1 text-sm text-text-muted">
          Hai autorizzato Regìa su Meta. Scegli la Pagina Facebook da associare al marchio
          <strong> {brand.displayName}</strong>. Se la Pagina ha un account Instagram Business
          collegato, verrà collegato anche quello.
        </p>
      </header>

      <MetaConnectClient
        pages={ses.pages.map((p) => ({
          id: p.id,
          name: p.name,
          category: p.category,
          igLinked: !!p.instagramBusinessAccountId,
          igUsername: p.instagramUsername,
        }))}
      />

      <p className="text-xs text-text-muted">
        <Link href="/impostazioni" className="underline hover:text-text">
          ← Annulla e torna a Impostazioni
        </Link>
      </p>
    </div>
  );
}
