// GET /api/auth/meta/callback?code=...&state=...
//
// Riceve il ritorno di Meta OAuth:
//  1. verifica lo state (HMAC + maxAge 10min)
//  2. scambia il code per un user token short-lived
//  3. upgrade a long-lived (60gg)
//  4. GET /me/accounts per avere la lista Pages + IG business
//  5. salva user token + lista Pages in cookie HTTPOnly firmato HMAC (TTL 10m)
//  6. redirecta a /impostazioni/meta-connect?brandId=... per scelta Page
//
// Se Meta ritorna error=access_denied, redirect a /impostazioni con
// messaggio di cortesia (niente sessione, niente cookie).

import { NextResponse } from "next/server";
import { getSessionOrRedirect } from "@/lib/auth/session";
import {
  exchangeCodeForShortLivedToken,
  upgradeToLongLivedUserToken,
  listUserPages,
  verifyOauthState,
  MetaConfigError,
  MetaOauthError,
} from "@/lib/meta/oauth";
import { writeMetaOauthSession } from "@/lib/meta/session-cookie";

export const runtime = "nodejs";

export async function GET(req: Request) {
  // Reconfermo la sessione utente anche al callback: senza, un attaccante
  // che fa phishing di una URL callback+state potrebbe forzare il
  // collegamento sul profilo di qualcun altro (comunque bloccato dal check
  // state.userId == session.userId sotto, ma meglio duplicare).
  const session = await getSessionOrRedirect();

  const url = new URL(req.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const error = url.searchParams.get("error");
  const errorReason = url.searchParams.get("error_reason");
  const errorDesc = url.searchParams.get("error_description");

  const baseReturn = "/impostazioni";
  if (error) {
    const q = new URLSearchParams({
      meta_err: errorReason || error,
      meta_desc: (errorDesc || "").slice(0, 200),
    });
    return NextResponse.redirect(new URL(`${baseReturn}?${q.toString()}`, req.url));
  }
  if (!code || !state) {
    return NextResponse.redirect(
      new URL(`${baseReturn}?meta_err=missing_params`, req.url),
    );
  }

  const verified = verifyOauthState(state);
  if (!verified) {
    return NextResponse.redirect(
      new URL(`${baseReturn}?meta_err=state_invalid_or_expired`, req.url),
    );
  }
  if (verified.userId !== session.userId) {
    return NextResponse.redirect(
      new URL(`${baseReturn}?meta_err=state_mismatch`, req.url),
    );
  }

  let userToken: string;
  let longLivedExpiresIn: number;
  try {
    const short = await exchangeCodeForShortLivedToken(code);
    const long = await upgradeToLongLivedUserToken(short.accessToken);
    userToken = long.accessToken;
    longLivedExpiresIn = long.expiresIn;
  } catch (err) {
    const msg =
      err instanceof MetaOauthError
        ? err.message
        : err instanceof MetaConfigError
          ? err.message
          : err instanceof Error
            ? err.message
            : "Scambio token Meta fallito.";
    console.error("[meta-oauth] exchange failed", { msg });
    return NextResponse.redirect(
      new URL(
        `${baseReturn}?meta_err=exchange_failed&meta_desc=${encodeURIComponent(msg.slice(0, 200))}`,
        req.url,
      ),
    );
  }

  let pages;
  try {
    pages = await listUserPages(userToken);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Lettura Pages fallita.";
    console.error("[meta-oauth] list pages failed", { msg });
    return NextResponse.redirect(
      new URL(
        `${baseReturn}?meta_err=list_pages_failed&meta_desc=${encodeURIComponent(msg.slice(0, 200))}`,
        req.url,
      ),
    );
  }

  await writeMetaOauthSession({
    userAccessToken: userToken,
    userTokenExpiresAt: Date.now() + longLivedExpiresIn * 1000,
    organizationId: session.organizationId,
    brandId: verified.brandId,
    userId: session.userId,
    pages,
    issuedAt: Date.now(),
  });

  const target = new URL(`/impostazioni/meta-connect`, req.url);
  target.searchParams.set("brandId", verified.brandId);
  return NextResponse.redirect(target);
}
