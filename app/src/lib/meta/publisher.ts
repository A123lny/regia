// Meta publisher (server-only). Thin wrapper su Graph API per:
//  - creare un post su una Facebook Page (optionally con published=false
//    per modalità test)
//  - cancellare un post FB per ID
//
// Non implementa pubblicazione IG in modalità test: Instagram non supporta
// il flag published=false nell'API v23, l'unica alternativa sarebbe
// pubblicare davvero e poi cancellare — rischioso. Per i test IG
// SIMULIAMO il post (log + record DB), nessuna chiamata Graph.

import "server-only";
import { META_GRAPH_BASE, MetaOauthError } from "./oauth";

export type FacebookTestPostInput = {
  pageId: string;
  pageAccessToken: string;
  message: string;
  // URL immagine opzionale (una sola in F1). Se presente, usiamo
  // /{page_id}/photos invece di /{page_id}/feed. Published=false funziona
  // identico su entrambi gli endpoint.
  imageUrl?: string;
};

export type FacebookTestPostResult = {
  // ID completo Facebook: {page_id}_{post_id}. Usato poi per DELETE.
  platformPostId: string;
  // URL "strumenti di pubblicazione" dove l'admin della Page vede il post
  // non pubblicato. Non tutti i post ritornano permalink_url utile.
  permalinkUrl: string | null;
};

/**
 * Crea un post su Facebook Page con published=false. Il post non è
 * pubblico: lo vedono solo gli admin della Pagina in
 * "Strumenti di pubblicazione → Post pubblicati / non pubblicati".
 * Serve pages_manage_posts nello scope OAuth.
 */
export async function publishFacebookTestPost(
  input: FacebookTestPostInput,
): Promise<FacebookTestPostResult> {
  const hasImage = Boolean(input.imageUrl?.trim());
  const endpoint = hasImage
    ? `${META_GRAPH_BASE}/${encodeURIComponent(input.pageId)}/photos`
    : `${META_GRAPH_BASE}/${encodeURIComponent(input.pageId)}/feed`;

  // Il body form-urlencoded è più compatibile di JSON per Graph.
  const body = new URLSearchParams();
  body.set("access_token", input.pageAccessToken);
  body.set("published", "false");
  if (hasImage) {
    body.set("url", input.imageUrl!);
    body.set("caption", input.message.slice(0, 5000));
  } else {
    body.set("message", input.message.slice(0, 5000));
  }

  const res = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString(),
    cache: "no-store",
    signal: AbortSignal.timeout(30_000),
  });
  const text = await res.text();
  if (!res.ok) {
    // Meta ritorna {"error":{"message":"...","type":"...","code":123,"error_subcode":...}}.
    // Propaga il MESSAGGIO ESATTO in MetaOauthError.message così la UI può
    // mostrarlo integralmente (requisito Andrea: "mostra l'errore esatto
    // di Meta, non un errore generico").
    let msg = text.slice(0, 500);
    try {
      const j = JSON.parse(text) as {
        error?: { message?: string; code?: number; error_subcode?: number; type?: string };
      };
      const e = j.error;
      if (e) {
        const parts: string[] = [];
        if (e.code !== undefined) parts.push(`code ${e.code}`);
        if (e.error_subcode !== undefined) parts.push(`subcode ${e.error_subcode}`);
        if (e.type) parts.push(e.type);
        const head = parts.length > 0 ? `[${parts.join(" · ")}] ` : "";
        msg = `${head}${e.message ?? text.slice(0, 300)}`;
      }
    } catch {
      // body non-JSON: msg già inizializzato con text raw
    }
    throw new MetaOauthError(msg, res.status);
  }
  const data = JSON.parse(text) as {
    id?: string;
    post_id?: string;
    permalink_url?: string;
  };
  // /photos ritorna { id: photo_id, post_id: {page}_{post} }
  // /feed  ritorna { id: {page}_{post} }
  const platformPostId = data.post_id ?? data.id;
  if (!platformPostId) {
    throw new MetaOauthError(
      `Meta ha accettato la richiesta ma non ha restituito il post_id: ${text.slice(0, 200)}`,
      502,
    );
  }
  return {
    platformPostId,
    permalinkUrl: data.permalink_url ?? null,
  };
}

// ────────────────────────────────────────────────────────────────────────
// Blocco AO: pubblicazione REALE (non test). Accetta message, imageUrl
// OPPURE videoUrl (mutually exclusive). Published=true di default; il
// caller passa published=false per modalità test.
// ────────────────────────────────────────────────────────────────────────
export type FacebookPublishInput = {
  pageId: string;
  pageAccessToken: string;
  message: string;
  // Esattamente uno tra imageUrl e videoUrl (o nessuno per text-only).
  imageUrl?: string;
  videoUrl?: string;
  published?: boolean; // default true
};

export type FacebookPublishResult = {
  platformPostId: string;
  permalinkUrl: string | null;
};

export async function publishFacebookPost(
  input: FacebookPublishInput,
): Promise<FacebookPublishResult> {
  const published = input.published ?? true;
  const hasVideo = Boolean(input.videoUrl?.trim());
  const hasImage = Boolean(input.imageUrl?.trim());
  if (hasVideo && hasImage) {
    throw new MetaOauthError(
      "publishFacebookPost: imageUrl e videoUrl sono mutuamente esclusivi.",
      400,
    );
  }
  const endpoint = hasVideo
    ? `${META_GRAPH_BASE}/${encodeURIComponent(input.pageId)}/videos`
    : hasImage
      ? `${META_GRAPH_BASE}/${encodeURIComponent(input.pageId)}/photos`
      : `${META_GRAPH_BASE}/${encodeURIComponent(input.pageId)}/feed`;

  const body = new URLSearchParams();
  body.set("access_token", input.pageAccessToken);
  body.set("published", String(published));
  if (hasVideo) {
    body.set("file_url", input.videoUrl!);
    body.set("description", input.message.slice(0, 5000));
  } else if (hasImage) {
    body.set("url", input.imageUrl!);
    body.set("caption", input.message.slice(0, 5000));
  } else {
    body.set("message", input.message.slice(0, 5000));
  }

  const res = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString(),
    cache: "no-store",
    // I video possono richiedere 30-60s di processing lato Meta prima del
    // 200 (anche se il successo del POST è immediato). 60s come margine.
    signal: AbortSignal.timeout(60_000),
  });
  const text = await res.text();
  if (!res.ok) {
    let msg = text.slice(0, 500);
    let errorCode: number | undefined;
    try {
      const j = JSON.parse(text) as {
        error?: { message?: string; code?: number; error_subcode?: number; type?: string };
      };
      const e = j.error;
      if (e) {
        errorCode = e.code;
        const parts: string[] = [];
        if (e.code !== undefined) parts.push(`code ${e.code}`);
        if (e.error_subcode !== undefined) parts.push(`subcode ${e.error_subcode}`);
        if (e.type) parts.push(e.type);
        const head = parts.length > 0 ? `[${parts.join(" · ")}] ` : "";
        msg = `${head}${e.message ?? text.slice(0, 300)}`;
      }
    } catch {
      // body non-JSON
    }
    const err = new MetaOauthError(msg, res.status);
    if (errorCode !== undefined) {
      (err as unknown as { errorCode?: number }).errorCode = errorCode;
    }
    throw err;
  }
  const data = JSON.parse(text) as {
    id?: string;
    post_id?: string;
    permalink_url?: string;
  };
  const platformPostId = data.post_id ?? data.id;
  if (!platformPostId) {
    throw new MetaOauthError(
      `Meta ha accettato la richiesta ma non ha restituito il post_id: ${text.slice(0, 200)}`,
      502,
    );
  }
  return {
    platformPostId,
    permalinkUrl: data.permalink_url ?? null,
  };
}

// Helper: fetcha permalink_url per un post FB già pubblicato.
// L'endpoint /feed/photos POST non sempre ritorna permalink; se mancante,
// chiamiamo /{post_id}?fields=permalink_url per averlo.
export async function getFacebookPostPermalink(input: {
  platformPostId: string;
  pageAccessToken: string;
}): Promise<string | null> {
  const url = new URL(
    `${META_GRAPH_BASE}/${encodeURIComponent(input.platformPostId)}`,
  );
  url.searchParams.set("fields", "permalink_url");
  url.searchParams.set("access_token", input.pageAccessToken);
  try {
    const res = await fetch(url.toString(), {
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { permalink_url?: string };
    return data.permalink_url ?? null;
  } catch {
    return null;
  }
}

/**
 * Blocco AQ: lista degli ultimi N post pubblicati della Page. Usata dal
 * "Collegalo manualmente" quando l'utente incolla un URL FB con pfbid
 * (opaque) invece dell'id numerico: cerchiamo il permalink che matcha.
 */
export type FacebookPagePost = {
  id: string; // formato {page_id}_{status_id}
  message: string | null;
  permalinkUrl: string | null;
  createdTime: string | null;
};

export async function listRecentFacebookPosts(input: {
  pageId: string;
  pageAccessToken: string;
  limit?: number;
}): Promise<FacebookPagePost[]> {
  const limit = Math.min(input.limit ?? 20, 50);
  const url = new URL(`${META_GRAPH_BASE}/${encodeURIComponent(input.pageId)}/posts`);
  url.searchParams.set("access_token", input.pageAccessToken);
  url.searchParams.set("fields", "id,message,permalink_url,created_time");
  url.searchParams.set("limit", String(limit));
  const res = await fetch(url.toString(), {
    cache: "no-store",
    signal: AbortSignal.timeout(20_000),
  });
  const text = await res.text();
  if (!res.ok) {
    let msg = text.slice(0, 500);
    try {
      const j = JSON.parse(text) as { error?: { message?: string; code?: number } };
      if (j.error?.message) {
        const code = j.error.code !== undefined ? `[code ${j.error.code}] ` : "";
        msg = `${code}${j.error.message}`;
      }
    } catch {
      // ignore
    }
    throw new MetaOauthError(msg, res.status);
  }
  const data = JSON.parse(text) as {
    data?: Array<{
      id?: string;
      message?: string;
      permalink_url?: string;
      created_time?: string;
    }>;
  };
  return (data.data ?? [])
    .filter((p): p is {
      id: string;
      message?: string;
      permalink_url?: string;
      created_time?: string;
    } => typeof p.id === "string")
    .map((p) => ({
      id: p.id,
      message: p.message ?? null,
      permalinkUrl: p.permalink_url ?? null,
      createdTime: p.created_time ?? null,
    }));
}

/**
 * Blocco AO hotfix: verifica che un post FB esista e appartenga alla Page.
 * Usato dall'azione di "Collega a post esistente" per recuperare manualmente
 * una bozza quando la pubblicazione e' avvenuta su Meta ma non salvata localmente.
 * Throw se non raggiungibile (token scaduto, id invalido, cross-page).
 */
export async function verifyFacebookPostExists(input: {
  platformPostId: string;
  pageAccessToken: string;
}): Promise<{ permalinkUrl: string | null; message: string | null; createdTime: string | null }> {
  const url = new URL(`${META_GRAPH_BASE}/${encodeURIComponent(input.platformPostId)}`);
  url.searchParams.set("fields", "permalink_url,message,created_time");
  url.searchParams.set("access_token", input.pageAccessToken);
  const res = await fetch(url.toString(), {
    cache: "no-store",
    signal: AbortSignal.timeout(15_000),
  });
  const text = await res.text();
  if (!res.ok) {
    let msg = text.slice(0, 500);
    try {
      const j = JSON.parse(text) as {
        error?: { message?: string; code?: number };
      };
      if (j.error?.message) {
        const code = j.error.code !== undefined ? `[code ${j.error.code}] ` : "";
        msg = `${code}${j.error.message}`;
      }
    } catch {
      // ignore
    }
    throw new MetaOauthError(msg, res.status);
  }
  const data = JSON.parse(text) as {
    permalink_url?: string;
    message?: string;
    created_time?: string;
  };
  return {
    permalinkUrl: data.permalink_url ?? null,
    message: data.message ?? null,
    createdTime: data.created_time ?? null,
  };
}

/**
 * Cancella un post Facebook per ID. ATTENZIONE: cancella sia i post
 * published=true sia i draft (published=false). Serve pages_manage_posts.
 */
export async function deleteFacebookPost(input: {
  platformPostId: string;
  pageAccessToken: string;
}): Promise<void> {
  const endpoint = `${META_GRAPH_BASE}/${encodeURIComponent(input.platformPostId)}`;
  const url = new URL(endpoint);
  url.searchParams.set("access_token", input.pageAccessToken);
  const res = await fetch(url.toString(), {
    method: "DELETE",
    cache: "no-store",
    signal: AbortSignal.timeout(20_000),
  });
  const text = await res.text().catch(() => "");
  if (!res.ok) {
    let msg = text.slice(0, 500);
    try {
      const j = JSON.parse(text) as {
        error?: { message?: string; code?: number; error_subcode?: number };
      };
      if (j.error?.message) {
        const code = j.error.code !== undefined ? `[code ${j.error.code}] ` : "";
        msg = `${code}${j.error.message}`;
      }
    } catch {
      // ignore
    }
    throw new MetaOauthError(msg, res.status);
  }
  try {
    const j = JSON.parse(text) as { success?: boolean };
    if (j.success === false) {
      throw new MetaOauthError("Meta ha risposto success:false sulla DELETE.", 502);
    }
  } catch (err) {
    if (err instanceof MetaOauthError) throw err;
    // body vuoto / non-JSON è OK: 200 basta
  }
}
