// Repo meta_test_posts: tracciamento dei post FB creati in modalità test
// e delle simulazioni IG. Tenant-scoped su organization_id.

import { getAdminClient } from "@/lib/db/admin";

export type MetaTestPost = {
  id: string;
  organizationId: string;
  brandId: string;
  draftId: string | null;
  platform: "facebook" | "instagram";
  platformPostId: string | null;
  simulated: boolean;
  captionPreview: string | null;
  createdAt: string;
  createdBy: string | null;
  deletedAt: string | null;
};

const SELECT_COLS =
  "id, organization_id, brand_id, draft_id, platform, platform_post_id, simulated, caption_preview, created_at, created_by, deleted_at";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function rowToPost(r: any): MetaTestPost {
  return {
    id: r.id,
    organizationId: r.organization_id,
    brandId: r.brand_id,
    draftId: r.draft_id ?? null,
    platform: r.platform as "facebook" | "instagram",
    platformPostId: r.platform_post_id ?? null,
    simulated: Boolean(r.simulated),
    captionPreview: r.caption_preview ?? null,
    createdAt: r.created_at,
    createdBy: r.created_by ?? null,
    deletedAt: r.deleted_at ?? null,
  };
}

export async function insertMetaTestPost(input: {
  organizationId: string;
  brandId: string;
  draftId: string | null;
  platform: "facebook" | "instagram";
  platformPostId: string | null;
  simulated: boolean;
  captionPreview: string | null;
  createdBy: string;
}): Promise<MetaTestPost> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = getAdminClient() as any;
  const { data, error } = await admin
    .from("meta_test_posts")
    .insert({
      organization_id: input.organizationId,
      brand_id: input.brandId,
      draft_id: input.draftId,
      platform: input.platform,
      platform_post_id: input.platformPostId,
      simulated: input.simulated,
      caption_preview: input.captionPreview,
      created_by: input.createdBy,
    })
    .select(SELECT_COLS)
    .single();
  if (error) throw new Error(`insertMetaTestPost: ${error.message}`);
  return rowToPost(data);
}

export async function listMetaTestPostsForBrand(
  organizationId: string,
  brandId: string,
  options: { includeDeleted?: boolean } = {},
): Promise<MetaTestPost[]> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = getAdminClient() as any;
  let q = admin
    .from("meta_test_posts")
    .select(SELECT_COLS)
    .eq("organization_id", organizationId)
    .eq("brand_id", brandId);
  if (!options.includeDeleted) q = q.is("deleted_at", null);
  const { data, error } = await q.order("created_at", { ascending: false }).limit(50);
  if (error) throw new Error(`listMetaTestPostsForBrand: ${error.message}`);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return ((data ?? []) as any[]).map(rowToPost);
}

export async function listMetaTestPostsForDraft(
  organizationId: string,
  draftId: string,
): Promise<MetaTestPost[]> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = getAdminClient() as any;
  const { data, error } = await admin
    .from("meta_test_posts")
    .select(SELECT_COLS)
    .eq("organization_id", organizationId)
    .eq("draft_id", draftId)
    .is("deleted_at", null)
    .order("created_at", { ascending: false });
  if (error) throw new Error(`listMetaTestPostsForDraft: ${error.message}`);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return ((data ?? []) as any[]).map(rowToPost);
}

export async function getMetaTestPostById(
  organizationId: string,
  id: string,
): Promise<MetaTestPost | null> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = getAdminClient() as any;
  const { data, error } = await admin
    .from("meta_test_posts")
    .select(SELECT_COLS)
    .eq("organization_id", organizationId)
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error(`getMetaTestPostById: ${error.message}`);
  return data ? rowToPost(data) : null;
}

export async function markMetaTestPostDeleted(
  organizationId: string,
  id: string,
): Promise<void> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = getAdminClient() as any;
  const { error } = await admin
    .from("meta_test_posts")
    .update({ deleted_at: new Date().toISOString() })
    .eq("organization_id", organizationId)
    .eq("id", id);
  if (error) throw new Error(`markMetaTestPostDeleted: ${error.message}`);
}
