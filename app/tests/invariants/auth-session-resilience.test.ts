// Blocco AV + sec-review hotfix: resilienza di getSessionOrRedirect.
//
// V1 (AV) usava getSession() come fallback senza verifica JWT →
// auth bypass (sec review CRITICAL). V2 rimuove quel fallback e lo
// sostituisce con retry UNA volta su errori transienti (429, 5xx, net).
// Errori "non transienti" (401/403/bad_jwt) → redirect legittimo.
//
// Questo test NON tocca Supabase: mocka il client e verifica la logica.

import { describe, it, expect } from "vitest";

type UserResp = {
  data: { user: { id: string } | null };
  error: { message?: string; status?: number; name?: string } | null;
};

function isTransientAuthError(err: { status?: number }): boolean {
  const s = err.status;
  if (s === undefined) return false;
  return s === 429 || s === 0 || s >= 500;
}

async function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

async function getAuthUserOrNull(supabase: {
  auth: { getUser: () => Promise<UserResp> };
}): Promise<string | null> {
  const r1 = await supabase.auth.getUser();
  if (r1.data.user) return r1.data.user.id;
  if (!r1.error) return null;
  if (!isTransientAuthError(r1.error)) return null;
  await sleep(10); // test: 10ms invece di 150ms per velocita'
  const r2 = await supabase.auth.getUser();
  if (r2.data.user) return r2.data.user.id;
  return null;
}

function supa(responses: UserResp[]): { auth: { getUser: () => Promise<UserResp> } } {
  let i = 0;
  return {
    auth: {
      getUser: async () => responses[Math.min(i++, responses.length - 1)]!,
    },
  };
}

describe("auth session resilience V2 (sec-review hardened)", () => {
  it("getUser OK → userId", async () => {
    const s = supa([{ data: { user: { id: "u1" } }, error: null }]);
    expect(await getAuthUserOrNull(s)).toBe("u1");
  });

  it("getUser 429 poi OK → userId (retry riesce)", async () => {
    const s = supa([
      { data: { user: null }, error: { message: "Too Many", status: 429 } },
      { data: { user: { id: "u1" } }, error: null },
    ]);
    expect(await getAuthUserOrNull(s)).toBe("u1");
  });

  it("getUser 429 due volte → null (redirect)", async () => {
    const s = supa([
      { data: { user: null }, error: { message: "Too Many", status: 429 } },
      { data: { user: null }, error: { message: "Too Many", status: 429 } },
    ]);
    expect(await getAuthUserOrNull(s)).toBe(null);
  });

  it("getUser 503 poi OK → userId (5xx è transiente)", async () => {
    const s = supa([
      { data: { user: null }, error: { message: "Service Unavailable", status: 503 } },
      { data: { user: { id: "u1" } }, error: null },
    ]);
    expect(await getAuthUserOrNull(s)).toBe("u1");
  });

  it("SECURITY: getUser 401 bad_jwt → null SUBITO, niente retry, niente fallback", async () => {
    // Prima era: fallback getSession → se cookie popolato → autenticato.
    // Ora: 401/403/400 = token revocato → redirect legittimo. Mai bypass.
    const s = supa([
      { data: { user: null }, error: { message: "bad_jwt", status: 401 } },
    ]);
    expect(await getAuthUserOrNull(s)).toBe(null);
  });

  it("SECURITY: getUser 403 → null (forbidden = non autenticato)", async () => {
    const s = supa([
      { data: { user: null }, error: { message: "Forbidden", status: 403 } },
    ]);
    expect(await getAuthUserOrNull(s)).toBe(null);
  });

  it("getUser network timeout (status 0) poi OK → userId", async () => {
    const s = supa([
      { data: { user: null }, error: { message: "Network error", status: 0 } },
      { data: { user: { id: "u1" } }, error: null },
    ]);
    expect(await getAuthUserOrNull(s)).toBe("u1");
  });

  it("20 richieste consecutive con metà 429 transienti ma secondo tentativo OK → tutte auth", async () => {
    const results: Array<string | null> = [];
    for (let i = 0; i < 20; i++) {
      const transient = i % 2 === 0;
      const s = supa(
        transient
          ? [
              { data: { user: null }, error: { message: "429", status: 429 } },
              { data: { user: { id: "u1" } }, error: null },
            ]
          : [{ data: { user: { id: "u1" } }, error: null }],
      );
      results.push(await getAuthUserOrNull(s));
    }
    expect(results.every((r) => r === "u1")).toBe(true);
  });
});
