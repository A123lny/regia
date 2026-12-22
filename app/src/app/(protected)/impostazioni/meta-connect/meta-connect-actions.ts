"use server";

// Server actions per il picker Meta (dopo OAuth callback).
//
// completeMetaConnectionAction(pageId):
//   - legge il cookie session (user token + pages + brandId)
//   - trova la Page scelta nella lista firmata server-side
//   - verifica che il pageToken funzioni (verifyPageToken)
//   - upsert in brand_social_accounts:
//       - platform=facebook: page_id, page_access_token, app_id
//       - platform=instagram (se Page ha instagram_business_account):
//           ig_business_account_id, page_access_token
//   - audit event
//   - cancella il cookie
//
// Il cookie protegge dal passare pageId arbitrari: solo le Page firmate
// nella propria sessione sono accettabili.

import { revalidatePath } from "next/cache";
import { getSessionOrRedirect } from "@/lib/auth/session";
import { requireCapability } from "@/lib/auth/permissions";
import { logAuditEvent } from "@/lib/audit/log";
import { getBrandById } from "@/modules/m02-brand/public";
import { saveBrandSocialAccount } from "@/modules/m02-brand/public";
import { verifyPageToken } from "@/lib/meta/oauth";
import {
  readMetaOauthSession,
  clearMetaOauthSession,
} from "@/lib/meta/session-cookie";

export type CompleteMetaConnectionResult =
  | {
      ok: true;
      pageId: string;
      pageName: string;
      igLinked: boolean;
      igUsername: string | null;
    }
  | { ok: false; error: string };

export async function completeMetaConnectionAction(input: {
  pageId: string;
}): Promise<CompleteMetaConnectionResult> {
  const session = await getSessionOrRedirect();
  try {
    requireCapability(session, "team.manage");
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Non autorizzato." };
  }

  const ses = await readMetaOauthSession();
  if (!ses) {
    return {
      ok: false,
      error: "Sessione OAuth scaduta. Ricollega il marchio con Meta.",
    };
  }
  if (ses.userId !== session.userId || ses.organizationId !== session.organizationId) {
    // Cookie di un altro utente / altra org: non dovrebbe accadere con
    // cookie HttpOnly + SameSite, ma meglio difendersi.
    await clearMetaOauthSession();
    return { ok: false, error: "Sessione OAuth non valida." };
  }
  const brand = await getBrandById(session.organizationId, ses.brandId);
  if (!brand) {
    await clearMetaOauthSession();
    return { ok: false, error: "Marchio non trovato." };
  }
  const page = ses.pages.find((p) => p.id === input.pageId);
  if (!page) {
    return {
      ok: false,
      error: "La Pagina scelta non è nella sessione OAuth. Riprova il collegamento.",
    };
  }
  const tokenOk = await verifyPageToken(page.id, page.accessToken);
  if (!tokenOk) {
    return {
      ok: false,
      error: "Token Pagina non valido. Riprova il collegamento.",
    };
  }

  // Upsert Facebook (campi conformi allo schema SOCIAL_PLATFORMS).
  // Salviamo anche user_access_token (long-lived ~60gg): serve per il picker
  // ad account Meta Ads (AP-2), che chiama /me/adaccounts fuori dal flow
  // OAuth. Tempo scadenza ms-epoch per avvisare rinnovo prima della scadenza.
  await saveBrandSocialAccount(brand.id, "facebook", {
    page_id: page.id,
    page_access_token: page.accessToken,
    app_id: process.env["META_APP_ID"] ?? "",
    user_access_token: ses.userAccessToken,
    user_token_expires_at: String(ses.userTokenExpiresAt),
  });

  // Upsert Instagram se la Page ha un IG Business collegato.
  let igLinked = false;
  if (page.instagramBusinessAccountId) {
    await saveBrandSocialAccount(brand.id, "instagram", {
      ig_business_account_id: page.instagramBusinessAccountId,
      page_access_token: page.accessToken,
    });
    igLinked = true;
  }

  await logAuditEvent({
    organizationId: session.organizationId,
    actorUserId: session.userId,
    actorKind: "user",
    action: "brand.social_connected",
    target: `brand:${brand.slug}`,
    details: {
      provider: "meta",
      platforms: igLinked ? ["facebook", "instagram"] : ["facebook"],
      pageId: page.id,
      pageName: page.name,
      ...(page.instagramBusinessAccountId && {
        igBusinessAccountId: page.instagramBusinessAccountId,
      }),
    },
  });

  await clearMetaOauthSession();
  revalidatePath("/impostazioni");
  return {
    ok: true,
    pageId: page.id,
    pageName: page.name,
    igLinked,
    igUsername: page.instagramUsername,
  };
}

export async function cancelMetaConnectionAction(): Promise<void> {
  await clearMetaOauthSession();
  revalidatePath("/impostazioni");
}
