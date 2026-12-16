// GET /api/auth/meta/start?brandId=...&returnTo=...
//
// Avvia OAuth Facebook Login: valida sessione utente, verifica che il
// brand appartenga alla sua org, firma uno `state` HMAC e redirecta
// a Meta OAuth dialog. Al ritorno Meta chiama /api/auth/meta/callback.

import { NextResponse } from "next/server";
import { getSessionOrRedirect } from "@/lib/auth/session";
import { requireCapability } from "@/lib/auth/permissions";
import { getBrandById } from "@/modules/m02-brand/public";
import {
  buildAuthDialogUrl,
  signOauthState,
  MetaConfigError,
} from "@/lib/meta/oauth";

export const runtime = "nodejs";

export async function GET(req: Request) {
  const session = await getSessionOrRedirect();
  // "Social connect" rientra nelle capability di gestione team/brand.
  try {
    requireCapability(session, "team.manage");
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "Non autorizzato." },
      { status: 403 },
    );
  }

  const url = new URL(req.url);
  const brandId = url.searchParams.get("brandId")?.trim();
  const returnTo = url.searchParams.get("returnTo")?.trim();
  if (!brandId) {
    return NextResponse.json({ ok: false, error: "brandId mancante." }, { status: 400 });
  }
  const brand = await getBrandById(session.organizationId, brandId);
  if (!brand) {
    return NextResponse.json(
      { ok: false, error: "Marchio non trovato o non appartiene alla tua org." },
      { status: 404 },
    );
  }

  let dialogUrl: string;
  try {
    const state = signOauthState({
      userId: session.userId,
      brandId,
      ...(returnTo && { returnTo }),
    });
    dialogUrl = buildAuthDialogUrl({ state });
  } catch (err) {
    if (err instanceof MetaConfigError) {
      // UX: invece di JSON 500, redirect a Impostazioni con un errore
      // leggibile che spiega esattamente che env manca lato server.
      const q = new URLSearchParams({
        meta_err: "app_not_configured",
        meta_desc:
          "META_APP_ID o META_APP_SECRET mancanti in produzione. L'Owner deve impostarle in Vercel → Settings → Environment Variables (ambiente Production) e redeployare.",
      });
      return NextResponse.redirect(new URL(`/impostazioni?${q.toString()}`, req.url));
    }
    throw err;
  }

  return NextResponse.redirect(dialogUrl);
}
