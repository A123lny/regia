// Blocco AV: resilienza di getSessionOrRedirect contro errori transienti
// (429 rate limit Supabase, race di refresh token tra richieste concorrenti).
//
// Scenario reale: 30/12/2026 pomeriggio, 8-10 navigazioni in pochi secondi
// facevano redirect a /login nonostante la sessione fosse valida. Causa: la
// vecchia implementazione trattava qualsiasi { user:null } come "non loggato"
// e redirectava. Non distingueva user:null+error (transiente) da user:null
// senza error (davvero non autenticato).
//
// Questo test NON chiama Supabase: mocka il client e verifica la logica del
// fallback. Per il test E2E "20 richieste reali di fila" serve un setup
// Playwright con Supabase vero, che oggi non abbiamo nel repo.

import { describe, it, expect } from "vitest";

// Riproduciamo la stessa forma di return di supabase.auth.getUser / getSession
// per testare il fallback senza importare il modulo reale (che trascinerebbe
// in react/next e romperebbe vitest).
type UserResp = {
  data: { user: { id: string } | null };
  error: { message: string; status?: number } | null;
};
type SessionResp = {
  data: { session: { user: { id: string } } | null };
};

async function getAuthUserWithFallback(supabase: {
  auth: {
    getUser: () => Promise<UserResp>;
    getSession: () => Promise<SessionResp>;
  };
}): Promise<{ userId: string | null; usedFallback: boolean }> {
  const { data: userData, error: userErr } = await supabase.auth.getUser();
  if (userData.user) return { userId: userData.user.id, usedFallback: false };
  if (!userErr) return { userId: null, usedFallback: false };
  const { data: sessionData } = await supabase.auth.getSession();
  if (sessionData.session?.user?.id) {
    return { userId: sessionData.session.user.id, usedFallback: true };
  }
  return { userId: null, usedFallback: false };
}

describe("auth session resilience (Blocco AV)", () => {
  it("getUser OK → ritorna userId, niente fallback", async () => {
    const supabase = {
      auth: {
        getUser: async () => ({ data: { user: { id: "u1" } }, error: null }),
        getSession: async () => ({ data: { session: null } }),
      },
    };
    const r = await getAuthUserWithFallback(supabase);
    expect(r).toEqual({ userId: "u1", usedFallback: false });
  });

  it("getUser 429 transiente ma getSession valida → fallback, NO redirect", async () => {
    const supabase = {
      auth: {
        getUser: async () => ({
          data: { user: null },
          error: { message: "Too Many Requests", status: 429 },
        }),
        getSession: async () => ({ data: { session: { user: { id: "u1" } } } }),
      },
    };
    const r = await getAuthUserWithFallback(supabase);
    expect(r).toEqual({ userId: "u1", usedFallback: true });
  });

  it("getUser refresh-token race ma getSession valida → fallback", async () => {
    const supabase = {
      auth: {
        getUser: async () => ({
          data: { user: null },
          error: { message: "Invalid Refresh Token: Already Used", status: 400 },
        }),
        getSession: async () => ({ data: { session: { user: { id: "u1" } } } }),
      },
    };
    const r = await getAuthUserWithFallback(supabase);
    expect(r.userId).toBe("u1");
    expect(r.usedFallback).toBe(true);
  });

  it("davvero non autenticato (user:null, error:null) → userId=null", async () => {
    const supabase = {
      auth: {
        getUser: async () => ({ data: { user: null }, error: null }),
        getSession: async () => ({ data: { session: null } }),
      },
    };
    const r = await getAuthUserWithFallback(supabase);
    expect(r.userId).toBe(null);
  });

  it("getUser errore + getSession vuoto → userId=null (redirect legittimo)", async () => {
    const supabase = {
      auth: {
        getUser: async () => ({
          data: { user: null },
          error: { message: "Network error" },
        }),
        getSession: async () => ({ data: { session: null } }),
      },
    };
    const r = await getAuthUserWithFallback(supabase);
    expect(r.userId).toBe(null);
  });

  it("20 richieste consecutive con metà transienti + metà OK → tutte autenticate", async () => {
    // Simula la concorrenza tipo navigazione rapida: ogni richiesta
    // alternativamente ha un errore 429 o OK. Nessuna deve "perdere" la sessione.
    const results: Array<{ userId: string | null; usedFallback: boolean }> = [];
    for (let i = 0; i < 20; i++) {
      const transient = i % 2 === 0;
      const supabase = {
        auth: {
          getUser: async () => ({
            data: transient ? { user: null } : { user: { id: "u1" } },
            error: transient ? { message: "Too Many Requests", status: 429 } : null,
          }),
          getSession: async () => ({ data: { session: { user: { id: "u1" } } } }),
        },
      };
      results.push(await getAuthUserWithFallback(supabase));
    }
    // TUTTE devono essere autenticate
    expect(results.every((r) => r.userId === "u1")).toBe(true);
    // Metà via fallback, metà direct
    expect(results.filter((r) => r.usedFallback).length).toBe(10);
  });
});
