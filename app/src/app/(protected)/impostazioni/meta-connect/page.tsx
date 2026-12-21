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
import {
  getBrandById,
  listBrands,
  listBrandSocialAccounts,
} from "@/modules/m02-brand/public";
import { readMetaOauthSession } from "@/lib/meta/session-cookie";
import { MetaConnectClient } from "./meta-connect-client";

// Blocco AO: similarity score tra nome Pagina FB e nome brand (0..1).
// Serve per preselezionare la Pagina più somigliante al brand nel picker.
function nameSimilarity(a: string, b: string): number {
  const norm = (s: string) =>
    s
      .toLowerCase()
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
  const na = norm(a);
  const nb = norm(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  if (na.includes(nb) || nb.includes(na)) return 0.8;
  // Jaccard sui token.
  const ta = new Set(na.split(/\s+/));
  const tb = new Set(nb.split(/\s+/));
  const inter = [...ta].filter((t) => tb.has(t)).length;
  const union = new Set([...ta, ...tb]).size;
  return union > 0 ? inter / union : 0;
}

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

  // Blocco AO: calcola per ogni Pagina FB:
  //  - similarity con il nome del brand (per preselection)
  //  - se già collegata a un ALTRO brand della stessa org (warning duplicato)
  const allBrands = await listBrands(session.organizationId, "active");
  const pagesWithMeta = await Promise.all(
    ses.pages.map(async (p) => {
      const similarity = nameSimilarity(p.name, brand.displayName);
      // Verifica se qualche brand (diverso dal corrente) ha già collegato
      // questa page_id.
      let linkedToOtherBrand: string | null = null;
      for (const b of allBrands) {
        if (b.id === brand.id) continue;
        try {
          const accs = await listBrandSocialAccounts(session.organizationId, b.id);
          const fb = accs.find(
            (a) =>
              a.platform === "facebook" &&
              a.isConnected &&
              a.credentials?.["page_id"] === p.id,
          );
          if (fb) {
            linkedToOtherBrand = b.displayName;
            break;
          }
        } catch {
          // ignore
        }
      }
      return {
        id: p.id,
        name: p.name,
        category: p.category,
        igLinked: !!p.instagramBusinessAccountId,
        igUsername: p.instagramUsername,
        similarity,
        linkedToOtherBrand,
      };
    }),
  );
  // Ordina per similarity DESC (ma manteniamo solo il top come preselezione).
  const sortedPages = [...pagesWithMeta].sort((a, b) => b.similarity - a.similarity);
  const topSimilarity = sortedPages[0]?.similarity ?? 0;
  // Preselezione: la Pagina con similarity più alta se >= 0.4 (soglia
  // ragionevole). Altrimenti nessuna (l'utente sceglie esplicito).
  const preselectedId = topSimilarity >= 0.4 ? sortedPages[0]!.id : null;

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
        pages={pagesWithMeta.map((p) => ({
          id: p.id,
          name: p.name,
          category: p.category,
          igLinked: p.igLinked,
          igUsername: p.igUsername,
          linkedToOtherBrand: p.linkedToOtherBrand,
        }))}
        preselectedId={preselectedId}
      />

      <p className="text-xs text-text-muted">
        <Link href="/impostazioni" className="underline hover:text-text">
          ← Annulla e torna a Impostazioni
        </Link>
      </p>
    </div>
  );
}
