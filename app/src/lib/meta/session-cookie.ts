// Cookie-based session per il passo intermedio del flusso OAuth Meta:
// dopo /api/auth/meta/callback (dove abbiamo user token + Pages) e prima
// che l'utente scelga QUALE Page collegare al brand, serve conservare:
//   - userAccessToken (long-lived)
//   - brandId
//   - lista Pages (id, name, pageAccessToken, igBusinessId, igUsername)
// Il cookie e' HTTPOnly + Secure + SameSite=Lax, firmato HMAC-SHA256.
// TTL 10 min — il tempo per selezionare la Page e cliccare "Collega".
//
// Scope: single browser tab dell'utente che ha appena fatto OAuth. Dopo
// il completeMetaConnection il cookie viene cancellato.

import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import type { MetaPage } from "./oauth";
import { getMetaCreds } from "./oauth";

const COOKIE_NAME = "regia_meta_oauth_session";
const COOKIE_MAX_AGE_SEC = 10 * 60;

export type MetaOauthSession = {
  userAccessToken: string;
  userTokenExpiresAt: number; // ms epoch
  organizationId: string;
  brandId: string;
  userId: string;
  pages: MetaPage[];
  issuedAt: number; // ms epoch
};

function sessionSecret(): string {
  const env = process.env["META_OAUTH_STATE_SECRET"];
  if (env && env.length >= 16) return env;
  return `meta-sess-${getMetaCreds().appSecret}`;
}

function sign(payloadB64: string): string {
  return createHmac("sha256", sessionSecret()).update(payloadB64).digest("base64url");
}

export async function writeMetaOauthSession(data: MetaOauthSession): Promise<void> {
  const payloadB64 = Buffer.from(JSON.stringify(data)).toString("base64url");
  const mac = sign(payloadB64);
  const value = `${payloadB64}.${mac}`;
  const jar = await cookies();
  jar.set(COOKIE_NAME, value, {
    httpOnly: true,
    secure: process.env["NODE_ENV"] === "production",
    sameSite: "lax",
    path: "/",
    maxAge: COOKIE_MAX_AGE_SEC,
  });
}

export async function readMetaOauthSession(): Promise<MetaOauthSession | null> {
  const jar = await cookies();
  const raw = jar.get(COOKIE_NAME)?.value;
  if (!raw) return null;
  const parts = raw.split(".");
  if (parts.length !== 2) return null;
  const payloadB64 = parts[0]!;
  const macGiven = parts[1]!;
  const macExpected = sign(payloadB64);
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
  const s = parsed as MetaOauthSession;
  // TTL duro oltre a quello del cookie (difesa in profondita').
  if (Date.now() - s.issuedAt > COOKIE_MAX_AGE_SEC * 1000) return null;
  return s;
}

export async function clearMetaOauthSession(): Promise<void> {
  const jar = await cookies();
  jar.delete(COOKIE_NAME);
}
