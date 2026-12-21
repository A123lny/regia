"use server";

// Blocco AO: Server Actions (session-checked) per pubblicazione Facebook.
// Il CORE (publishDraftToFacebookCore) sta in src/lib/meta/
// facebook-publish-core.ts con "server-only": NON e' esposto come
// server action — altrimenti un client attaccante potrebbe passare
// organizationId arbitrario per publish cross-tenant.

import { revalidatePath } from "next/cache";
import { getSessionOrRedirect } from "@/lib/auth/session";
import { requireCapability } from "@/lib/auth/permissions";
import { logAuditEvent } from "@/lib/audit/log";
import {
  getBrandById,
  listBrandSocialAccounts,
} from "@/modules/m02-brand/public";
import { getContentDraft } from "@/modules/m03-editorial/public";
import { deleteFacebookPost } from "@/lib/meta/publisher";
import {
  publishDraftToFacebookCore,
  type FacebookPublishResult,
} from "@/lib/meta/facebook-publish-core";

export type { FacebookPublishResult };

export async function publishDraftToFacebookNowAction(input: {
  draftId: string;
}): Promise<FacebookPublishResult> {
  const session = await getSessionOrRedirect();
  try {
    requireCapability(session, "content.publish");
  } catch (err) {
    return {
      ok: false,
      errorCode: null,
      errorMessage: err instanceof Error ? err.message : "Non autorizzato.",
    };
  }
  const r = await publishDraftToFacebookCore({
    draftId: input.draftId,
    organizationId: session.organizationId,
    triggeredBy: "user",
    actorUserId: session.userId,
  });
  // Ricostruisci il brand slug per revalidate.
  const draft = await getContentDraft(input.draftId, session.organizationId);
  if (draft) {
    const brand = await getBrandById(session.organizationId, draft.brandId);
    if (brand) {
      revalidatePath(`/contenuti/${brand.slug}/${draft.id}`);
      revalidatePath(`/contenuti/${brand.slug}`);
    }
  }
  return r;
}

export async function deleteFacebookPostOfDraftAction(input: {
  draftId: string;
}): Promise<{ ok: boolean; error?: string }> {
  const session = await getSessionOrRedirect();
  try {
    requireCapability(session, "content.publish");
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Non autorizzato." };
  }

  const draft = await getContentDraft(input.draftId, session.organizationId);
  if (!draft) return { ok: false, error: "Bozza non trovata." };
  if (!draft.publishedPlatformPostId) {
    return { ok: false, error: "Nessun post Facebook da eliminare." };
  }
  const brand = await getBrandById(session.organizationId, draft.brandId);
  if (!brand) return { ok: false, error: "Marchio non trovato." };
  const accounts = await listBrandSocialAccounts(session.organizationId, brand.id);
  const fb = accounts.find((a) => a.platform === "facebook" && a.isConnected);
  const pageToken = fb?.credentials?.["page_access_token"] ?? "";
  if (!pageToken) {
    return {
      ok: false,
      error:
        "Pagina Facebook non più collegata. Collega di nuovo e ritenta.",
    };
  }

  try {
    await deleteFacebookPost({
      platformPostId: draft.publishedPlatformPostId,
      pageAccessToken: pageToken,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Errore Meta sconosciuto.";
    return { ok: false, error: `Meta ha rifiutato la cancellazione: ${msg}` };
  }

  // Azzera manualmente i campi FB (il markDraftFacebookOutcome accetta
  // undefined ma la nostra firma exactOptional non lo permette senza
  // passarli: facciamolo via admin client).
  const { getAdminClient } = await import("@/lib/db/admin");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = getAdminClient() as any;
  await admin
    .from("content_drafts")
    .update({
      published_platform_post_id: null,
      published_permalink_url: null,
      published_in_test: false,
      publish_error_code: null,
      publish_error_message: null,
    })
    .eq("id", input.draftId)
    .eq("organization_id", session.organizationId);

  await logAuditEvent({
    organizationId: session.organizationId,
    actorUserId: session.userId,
    actorKind: "user",
    action: "editorial.draft_facebook_post_deleted",
    target: `brand:${brand.slug}`,
    details: {
      draftId: input.draftId,
      platformPostId: draft.publishedPlatformPostId,
      wasTest: draft.publishedInTest,
    },
  });
  revalidatePath(`/contenuti/${brand.slug}/${input.draftId}`);
  return { ok: true };
}
