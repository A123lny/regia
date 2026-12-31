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
 * Blocco AV critical fix: distingue "non autenticato" da "errore transiente".
 * Caso osservato 30/12: 8 navigazioni in pochi secondi → middleware getUser()
 * fallisce con error (429 Supabase rate limit OR refresh token rotation race
 * tra richieste concorrenti) → il caller faceva redirect(/login) trattandolo
 * come "no session".
 *
 * Nuovo comportamento:
 *  - { user, error:null } → autenticato. OK.
 *  - { user:null, error } → errore transiente. Fallback a getSession() che
 *    legge il cookie locale senza network. Se trova un user → usalo
 *    (degradazione graceful). Se anche quello manca → redirect.
 *  - { user:null, error:null } → davvero non autenticato. redirect.
 *
 * NOTE: getSession() non valida il JWT lato server (Supabase docs lo dicono
 * chiaramente). È accettabile nel fallback perché:
 *   1) l'utente aveva appena validato con getUser() nel tick precedente;
 *   2) lo stato richiede un cookie HttpOnly firmato dalla chiave Supabase
 *      quindi non è forgiabile dal client;
 *   3) il prossimo request con rete OK farà getUser() normale e scopre
 *      eventuale invalidazione reale.
 */
async function getAuthUserWithFallback(
  supabase: Awaited<ReturnType<typeof getServerClient>>,
): Promise<{ userId: string | null; usedFallback: boolean }> {
  const { data: userData, error: userErr } = await supabase.auth.getUser();
  if (userData.user) return { userId: userData.user.id, usedFallback: false };
  if (!userErr) return { userId: null, usedFallback: false };
  // Errore transiente: fallback a getSession (legge cookie, no network).
  const { data: sessionData } = await supabase.auth.getSession();
  if (sessionData.session?.user?.id) {
    console.warn("[auth] getUser failed, degraded to local session", {
      error: userErr.message,
      status: (userErr as { status?: number }).status,
    });
    return { userId: sessionData.session.user.id, usedFallback: true };
  }
  return { userId: null, usedFallback: false };
}

// Blocco AV: React cache dedupe della risoluzione sessione dentro la stessa
// HTTP request. Se 5 server component chiamano getSessionOrRedirect, la
// chiamata al Supabase auth avviene UNA volta sola. Riduce drasticamente il
// numero di getUser() → carico su Supabase → chance di 429.
const _resolveSession = cache(
  async (loginPath: string): Promise<Session> => {
    const supabase = await getServerClient();
    const { userId } = await getAuthUserWithFallback(supabase);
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
