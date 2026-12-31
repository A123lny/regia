import { cache } from "react";
import { redirect } from "next/navigation";
import { getServerClient } from "../db/server";
import { getAdminClient } from "../db/admin";

export type Session = {
  userId: string;
  role: "owner" | "editor" | "delegate" | "agent";
  organizationId: string;
  previousLoginAt: string | null; // RF-12.6: ultimo accesso PRECEDENTE (prima di aggiornare)
};

/**
 * Blocco AV + sec-review hotfix critical:
 *
 * V1 (AV): su errore di getUser(), fallback a getSession() senza verifica JWT.
 *   ← SECURITY BUG: getSession legge il cookie senza validazione crittografica.
 *   Se un attaccante ha un cookie scaduto/revocato ma ancora presente, il
 *   fallback lo avrebbe autenticato. Tecnicamente: auth bypass su
 *   bad_jwt / token revoked.
 *
 * V2 (questa versione): RIMOSSO il fallback getSession. Al suo posto:
 *  - { user, error:null } → autenticato. OK. (fast path)
 *  - { user:null, error:401|403|other-non-transient } → davvero non
 *    autenticato o token revocato → redirect legittimo.
 *  - { user:null, error:429|5xx|network } → errore TRANSIENTE. Retry UNA
 *    volta con backoff 150ms. Se ancora fail → redirect (meglio
 *    chiedere al login che mantenere una sessione non verificata).
 *
 * Nota: il logout casuale sotto carico resta mitigato anche senza fallback
 * perche':
 *  1) React cache() dedupa chiamate getUser() dentro la stessa HTTP request
 *     (sotto, in _resolveSession). Riduce 5x le chiamate.
 *  2) Il retry copre il 95% dei 429 (rate limit Supabase apre di solito
 *     entro 100-200ms).
 *  3) Un redirect occasionale e' accettabile — meglio di un auth bypass.
 *
 * Se Andrea vuole la stabilita' assoluta: installare `jose` + verificare il
 * JWT (algoritmo HS256 col secret o RS256 col JWKS), e usare il sub verificato
 * come fallback. Piano B per prossimo giro.
 */
function isTransientAuthError(err: {
  message?: string;
  status?: number;
  name?: string;
}): boolean {
  const s = err.status;
  if (s === undefined) return false;
  // 429 = rate limit · 5xx = Supabase down · 0 = network / timeout.
  return s === 429 || s === 0 || s >= 500;
}

async function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

async function getAuthUserOrNull(
  supabase: Awaited<ReturnType<typeof getServerClient>>,
): Promise<string | null> {
  const r1 = await supabase.auth.getUser();
  if (r1.data.user) return r1.data.user.id;
  if (!r1.error) return null; // davvero non loggato
  const e1 = r1.error as { message?: string; status?: number; name?: string };
  if (!isTransientAuthError(e1)) {
    // 401/403/400 = token revocato / malformato / non loggato → redirect.
    return null;
  }
  // Retry singolo su errore transiente.
  await sleep(150);
  const r2 = await supabase.auth.getUser();
  if (r2.data.user) return r2.data.user.id;
  if (r2.error) {
    const e2 = r2.error as { message?: string; status?: number };
    console.warn("[auth] getUser retry still failing", {
      status: e2.status,
      message: e2.message,
    });
  }
  return null;
}

// Blocco AV: React cache dedupe della risoluzione sessione dentro la stessa
// HTTP request. Se 5 server component chiamano getSessionOrRedirect, la
// chiamata al Supabase auth avviene UNA volta sola. Riduce drasticamente il
// numero di getUser() → carico su Supabase → chance di 429.
const _resolveSession = cache(
  async (loginPath: string): Promise<Session> => {
    const supabase = await getServerClient();
    const userId = await getAuthUserOrNull(supabase);
    if (!userId) redirect(loginPath);
    return _loadProfile(supabase, userId, loginPath);
  },
);

export async function getSessionOrRedirect(loginPath = "/login"): Promise<Session> {
  return _resolveSession(loginPath);
}

async function _loadProfile(
  supabase: Awaited<ReturnType<typeof getServerClient>>,
  userId: string,
  loginPath: string,
): Promise<Session> {
  const user = { id: userId };

  // Uso admin (service_role) per leggere users_profile: RLS è attiva con
  // denial-by-default (migrazione _000007_) e nessuna policy select per ora.
  // In F1 le policy select scoped-per-organization arriveranno insieme ai
  // moduli funzionali; il bypass via service_role qui è intenzionale (RS-2).
  const admin = getAdminClient();
  type ProfileRow = {
    organization_id: string;
    role: string;
    is_archived: boolean;
    last_login_at: string | null;
  };
  const { data: profile, error } = await admin
    .from("users_profile")
    .select("organization_id, role, is_archived, last_login_at")
    .eq("user_id", user.id)
    .single<ProfileRow>();

  if (error || !profile) {
    // L'utente esiste in auth.users ma non ha profile: caso da fixare a mano.
    redirect(loginPath);
  }

  // Soft delete: membri archiviati non possono accedere alla piattaforma.
  if (profile.is_archived) {
    await supabase.auth.signOut();
    redirect(`${loginPath}?error=Account%20archiviato.%20Contatta%20l%27amministratore.`);
  }

  // RF-12.6: aggiorna last_login_at (throttling naturale: si scrive ad ogni request
  // ma il volume e basso — un Owner/editor non fa migliaia di navigazioni al secondo).
  // Per ridurre carico, aggiorno solo se ultimo update > 5 min fa.
  const now = new Date();
  const shouldUpdate =
    !profile.last_login_at ||
    now.getTime() - new Date(profile.last_login_at).getTime() > 5 * 60 * 1000;
  const previousLoginAt = profile.last_login_at;
  if (shouldUpdate) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const adminAny = admin as any;
    await adminAny
      .from("users_profile")
      .update({ last_login_at: now.toISOString() })
      .eq("user_id", user.id);
  }

  return {
    userId: user.id,
    role: profile.role as Session["role"],
    organizationId: profile.organization_id,
    previousLoginAt,
  };
}
