// Meta (Facebook/Instagram) OAuth helpers.
// Flusso web Facebook Login:
//   1) /api/auth/meta/start  → redirect a www.facebook.com/<ver>/dialog/oauth
//   2) utente autorizza → redirect a /api/auth/meta/callback?code=...&state=...
//   3) server scambia code → short-lived user token
//   4) server upgrada a long-lived user token (60gg)
//   5) GET /me/accounts → lista Pages + loro page_access_token
//   6) Per ogni Page controlla instagram_business_account
//   7) Salviamo per il brand scelto page_access_token + ig_business_account_id
//
// Nessun client SDK: solo fetch. Zero segreti nel bundle client (file server-only).

import "server-only";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { getAppBaseUrlOrThrow } from "@/lib/app-url";

export const META_GRAPH_VERSION = "v23.0";
export const META_GRAPH_BASE = `https://graph.facebook.com/${META_GRAPH_VERSION}`;
export const META_DIALOG_BASE = `https://www.facebook.com/${META_GRAPH_VERSION}/dialog/oauth`;

// Scope minimi per COLLEGAMENTO + successivo publishing basic.
// pages_show_list: listare le Pagine dell'utente.
// pages_read_engagement + pages_manage_posts: lettura insights + futura
//   pubblicazione post FB (richiede App Review per advanced access).
// pages_manage_metadata: nome/foto Page.
// instagram_basic: profilo IG Business.
// instagram_content_publish: futura pubblicazione IG (App Review per live).
// business_management: solo se l'app è collegata a un portfolio business.
// business_management (Blocco AN round 5): le Pagine Lenny e Stazione sono
// sotto un portfolio business. Senza questo scope /me/accounts torna la
// lista vuota per i Business Users e le Pagine non appaiono nel picker.
// Blocco AP: ads_management + ads_read per sponsorizzazioni Meta Ads
// (promote di post FB gia' pubblicati). Advanced access richiede App Review
// Meta aggiuntiva — fino a quel momento funziona SOLO con ad account di cui
// l'utente autenticato e' admin (test users / sviluppatori / tester app).
export const META_SCOPES = [
  "public_profile",
  "email",
  "pages_show_list",
  "pages_read_engagement",
  "pages_manage_posts",
  "pages_manage_metadata",
  "instagram_basic",
  "instagram_content_publish",
  "business_management",
  "ads_management",
  "ads_read",
];

export class MetaConfigError extends Error {
  constructor(msg = "Meta app non configurata (META_APP_ID / META_APP_SECRET mancanti).") {
    super(msg);
    this.name = "MetaConfigError";
  }
}
export class MetaOauthError extends Error {
  constructor(
    msg: string,
    readonly status: number = 0,
  ) {
    super(msg);
    this.name = "MetaOauthError";
  }
}

export function getMetaCreds(): { appId: string; appSecret: string } {
  const appId = process.env["META_APP_ID"];
  const appSecret = process.env["META_APP_SECRET"];
  if (!appId || !appSecret) throw new MetaConfigError();
  return { appId, appSecret };
}

export function buildRedirectUri(): string {
  // Round 5: MAI piu' VERCEL_URL (dominio del singolo deployment) perche'
  // genera redirect_uri tipo "regia-xxx-refi5.vercel.app" che non matcha
  // quello registrato in Meta. Usa getAppBaseUrl (APP_BASE_URL prima,
  // poi NEXT_PUBLIC_APP_URL, poi VERCEL_PROJECT_PRODUCTION_URL).
  let appUrl: string;
  try {
    appUrl = getAppBaseUrlOrThrow("Meta OAuth buildRedirectUri");
  } catch {
    throw new MetaConfigError(
      "URL app non configurato: imposta APP_BASE_URL su Vercel (es. https://regia-sigma.vercel.app).",
    );
  }
  if (!appUrl) {
    throw new MetaConfigError(
      "URL app non configurato: imposta APP_BASE_URL su Vercel.",
    );
  }
  return `${appUrl}/api/auth/meta/callback`;
}

// ────────────────────────────────────────────────────────────────────────
// State HMAC: lega la richiesta OAuth all'utente+brand per evitare CSRF.
// payload = userId|brandId|nonce|issuedAt
// state = payloadBase64 + "." + hmac
// ────────────────────────────────────────────────────────────────────────

function stateSecret(): string {
  const env = process.env["META_OAUTH_STATE_SECRET"];
  if (env && env.length >= 16) return env;
  // Fallback: deriva dall'app secret (rota col secret).
  const { appSecret } = getMetaCreds();
  return `meta-state-${appSecret}`;
}

export function signOauthState(input: {
  userId: string;
  brandId: string;
  returnTo?: string;
}): string {
  const nonce = randomBytes(8).toString("hex");
  const issuedAt = Date.now();
  const payload = JSON.stringify({
    u: input.userId,
    b: input.brandId,
    n: nonce,
    t: issuedAt,
    r: input.returnTo ?? null,
  });
  const payloadB64 = Buffer.from(payload).toString("base64url");
  const mac = createHmac("sha256", stateSecret()).update(payloadB64).digest("base64url");
  return `${payloadB64}.${mac}`;
}

export type VerifiedOauthState = {
  userId: string;
  brandId: string;
  nonce: string;
  issuedAt: number;
  returnTo: string | null;
};

export function verifyOauthState(
  state: string,
  options: { maxAgeMs?: number } = {},
): VerifiedOauthState | null {
  const maxAgeMs = options.maxAgeMs ?? 10 * 60 * 1000; // 10 min
  const parts = state.split(".");
  if (parts.length !== 2) return null;
  const payloadB64 = parts[0]!;
  const macGiven = parts[1]!;
  const macExpected = createHmac("sha256", stateSecret()).update(payloadB64).digest("base64url");
  const a = Buffer.from(macGiven);
  const b = Buffer.from(macExpected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf-8"));
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;
  const p = parsed as Record<string, unknown>;
  const userId = typeof p["u"] === "string" ? p["u"] : null;
  const brandId = typeof p["b"] === "string" ? p["b"] : null;
  const nonce = typeof p["n"] === "string" ? p["n"] : null;
  const issuedAt = typeof p["t"] === "number" ? p["t"] : null;
  const returnTo = typeof p["r"] === "string" ? p["r"] : null;
  if (!userId || !brandId || !nonce || !issuedAt) return null;
  if (Date.now() - issuedAt > maxAgeMs) return null;
  return { userId, brandId, nonce, issuedAt, returnTo };
}

// ────────────────────────────────────────────────────────────────────────
// Dialog URL + Token exchange
// ────────────────────────────────────────────────────────────────────────

export function buildAuthDialogUrl(input: { state: string }): string {
  const { appId } = getMetaCreds();
  const redirectUri = buildRedirectUri();
  const u = new URL(META_DIALOG_BASE);
  u.searchParams.set("client_id", appId);
  u.searchParams.set("redirect_uri", redirectUri);
  u.searchParams.set("state", input.state);
  u.searchParams.set("response_type", "code");
  u.searchParams.set("scope", META_SCOPES.join(","));
  return u.toString();
}

async function graphGet<T>(
  path: string,
  params: Record<string, string>,
): Promise<T> {
  const u = new URL(`${META_GRAPH_BASE}${path.startsWith("/") ? path : `/${path}`}`);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  const res = await fetch(u.toString(), {
    cache: "no-store",
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) {
    let bodyText = "";
    try {
      bodyText = await res.text();
    } catch {
      // ignore
    }
    throw new MetaOauthError(
      `Graph API ${path} fallita (${res.status}): ${bodyText.slice(0, 300)}`,
      res.status,
    );
  }
  return (await res.json()) as T;
}

export async function exchangeCodeForShortLivedToken(code: string): Promise<{
  accessToken: string;
  expiresIn: number;
}> {
  const { appId, appSecret } = getMetaCreds();
  const redirectUri = buildRedirectUri();
  const r = await graphGet<{ access_token: string; expires_in?: number }>("/oauth/access_token", {
    client_id: appId,
    client_secret: appSecret,
    redirect_uri: redirectUri,
    code,
  });
  return { accessToken: r.access_token, expiresIn: r.expires_in ?? 0 };
}

export async function upgradeToLongLivedUserToken(shortLivedToken: string): Promise<{
  accessToken: string;
  expiresIn: number;
}> {
  const { appId, appSecret } = getMetaCreds();
  const r = await graphGet<{ access_token: string; expires_in?: number }>("/oauth/access_token", {
    grant_type: "fb_exchange_token",
    client_id: appId,
    client_secret: appSecret,
    fb_exchange_token: shortLivedToken,
  });
  // Long-lived user: ~60gg (expires_in ~5184000s). Se Meta non lo manda,
  // assumiamo 60gg come da documentazione.
  return {
    accessToken: r.access_token,
    expiresIn: r.expires_in ?? 60 * 24 * 60 * 60,
  };
}

// ────────────────────────────────────────────────────────────────────────
// Pages + Instagram Business discovery
// ────────────────────────────────────────────────────────────────────────

export type MetaPage = {
  id: string;
  name: string;
  accessToken: string; // Page Access Token (gia' long-lived se derivato da long-lived user)
  category: string | null;
  instagramBusinessAccountId: string | null;
  instagramUsername: string | null;
};

export async function listUserPages(userAccessToken: string): Promise<MetaPage[]> {
  // Richiesta con field expansion per prendere IG business in un giro solo.
  const r = await graphGet<{
    data: Array<{
      id: string;
      name: string;
      access_token: string;
      category?: string;
      instagram_business_account?: { id: string; username?: string };
    }>;
  }>("/me/accounts", {
    access_token: userAccessToken,
    fields: "id,name,access_token,category,instagram_business_account{id,username}",
    limit: "100",
  });
  return r.data.map((p) => ({
    id: p.id,
    name: p.name,
    accessToken: p.access_token,
    category: p.category ?? null,
    instagramBusinessAccountId: p.instagram_business_account?.id ?? null,
    instagramUsername: p.instagram_business_account?.username ?? null,
  }));
}

// ────────────────────────────────────────────────────────────────────────
// Blocco AP: Ad Accounts discovery (richiede ads_management/ads_read scope)
// ────────────────────────────────────────────────────────────────────────

export type MetaAdAccount = {
  // id formato "act_123456". Identifier che useremo per tutte le call ads.
  id: string;
  // accountId numerico senza "act_" prefix (serve solo in alcuni context).
  accountId: string;
  name: string;
  // ISO 4217 (EUR, USD, etc). Usata per convertire budget e insights.
  currency: string;
  // 1=ACTIVE, 2=DISABLED, 3=UNSETTLED, 7=PENDING_RISK_REVIEW, 8=PENDING_SETTLEMENT,
  // 9=IN_GRACE_PERIOD, 100=PENDING_CLOSURE, 101=CLOSED, 201=ANY_ACTIVE, 202=ANY_CLOSED.
  // Noi accettiamo solo 1 (ACTIVE) per creare campagne; altri → avviso.
  accountStatus: number;
  // true se l'account ha almeno un metodo di pagamento configurato (carta/bonifico).
  // Se false, Meta rifiuta la creazione di campagne reali → UI avvisa.
  hasPaymentMethod: boolean;
  // Timezone dell'account (serve per interpretare end_time della campagna).
  timezoneName: string | null;
};

const AD_ACCOUNT_STATUS_LABELS: Record<number, string> = {
  1: "attivo",
  2: "disattivato",
  3: "non pagato",
  7: "in revisione rischio",
  8: "in attesa di pagamento",
  9: "periodo di tolleranza",
  100: "in chiusura",
  101: "chiuso",
};

export function adAccountStatusLabel(status: number): string {
  return AD_ACCOUNT_STATUS_LABELS[status] ?? `stato ${status}`;
}

/**
 * Lista ad account che l'utente autenticato puo' amministrare.
 * Richiede scope ads_management o ads_read.
 */
export async function listUserAdAccounts(userAccessToken: string): Promise<MetaAdAccount[]> {
  const r = await graphGet<{
    data: Array<{
      id: string;
      account_id: string;
      name?: string;
      currency?: string;
      account_status?: number;
      funding_source?: string;
      timezone_name?: string;
    }>;
  }>("/me/adaccounts", {
    access_token: userAccessToken,
    fields: "id,account_id,name,currency,account_status,funding_source,timezone_name",
    limit: "100",
  });
  return r.data.map((a) => ({
    id: a.id,
    accountId: a.account_id,
    name: a.name ?? a.id,
    currency: a.currency ?? "EUR",
    accountStatus: a.account_status ?? 0,
    // funding_source e' un id numerico quando c'e' un metodo di pagamento.
    // Null/undefined/"" → nessun metodo.
    hasPaymentMethod: Boolean(a.funding_source && a.funding_source !== "0"),
    timezoneName: a.timezone_name ?? null,
  }));
}

// Verifica che il page token sia valido (chiamata leggera a /{page_id}).
export async function verifyPageToken(pageId: string, pageToken: string): Promise<boolean> {
  try {
    await graphGet<{ id: string }>(`/${encodeURIComponent(pageId)}`, {
      access_token: pageToken,
      fields: "id",
    });
    return true;
  } catch {
    return false;
  }
}
