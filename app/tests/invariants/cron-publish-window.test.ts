// Blocco AR: invariante del cron auto-publish dopo l'incidente del
// 22/12/2026 12:01 (3 bozze di mesi fa pubblicate automaticamente).
//
// Cosa deve succedere:
//   - listScheduledDue NON deve ritornare una bozza scheduled 2 giorni fa
//   - idem per una bozza marcata is_seed
//   - idem per una bozza di brand con auto_publish_facebook_enabled=false
//   - DEVE ritornare una bozza approvata, non-seed, con scheduled_at nei
//     30 min passati, su brand con auto_publish acceso.

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createClient } from "@supabase/supabase-js";
import { listScheduledDue } from "@/modules/m03-editorial/public";

const SUPABASE_URL = process.env["NEXT_PUBLIC_SUPABASE_URL"] ?? "http://127.0.0.1:54520";
const SERVICE_ROLE = process.env["SUPABASE_SERVICE_ROLE_KEY"] ?? "";
const admin = createClient(SUPABASE_URL, SERVICE_ROLE, { auth: { persistSession: false } });

describe("Cron publish window (RS-3, Blocco AR)", () => {
  let orgId: string;
  let brandEnabledId: string;
  let brandDisabledId: string;
  const insertedDraftIds: string[] = [];

  beforeAll(async () => {
    const org = await admin
      .from("organizations")
      .insert({ name: "Test Org — cron window" })
      .select("id")
      .single();
    if (org.error || !org.data) throw new Error(`Setup org: ${org.error?.message}`);
    orgId = (org.data as { id: string }).id;

    const brandOn = await admin
      .from("brands")
      .insert({
        organization_id: orgId,
        slug: `cron-on-${orgId.slice(0, 8)}`,
        display_name: "Cron ON",
        auto_publish_facebook_enabled: true,
      })
      .select("id")
      .single();
    if (brandOn.error || !brandOn.data) throw new Error(`Setup brand ON: ${brandOn.error?.message}`);
    brandEnabledId = (brandOn.data as { id: string }).id;

    const brandOff = await admin
      .from("brands")
      .insert({
        organization_id: orgId,
        slug: `cron-off-${orgId.slice(0, 8)}`,
        display_name: "Cron OFF",
        auto_publish_facebook_enabled: false,
      })
      .select("id")
      .single();
    if (brandOff.error || !brandOff.data)
      throw new Error(`Setup brand OFF: ${brandOff.error?.message}`);
    brandDisabledId = (brandOff.data as { id: string }).id;
  });

  afterAll(async () => {
    if (insertedDraftIds.length > 0) {
      await admin.from("content_drafts").delete().in("id", insertedDraftIds);
    }
    if (orgId) {
      await admin.from("brands").delete().eq("organization_id", orgId);
      await admin.from("organizations").delete().eq("id", orgId);
    }
  });

  async function insertDraft(input: {
    brandId: string;
    scheduledHoursAgo: number;
    isSeed: boolean;
    approved: boolean;
    titleSuffix: string;
  }): Promise<string> {
    const nowMs = Date.now();
    const approvedAt = input.approved
      ? new Date(nowMs - 2 * 24 * 60 * 60 * 1000).toISOString()
      : null;
    const scheduledAt = new Date(nowMs - input.scheduledHoursAgo * 60 * 60 * 1000).toISOString();
    const { data, error } = await admin
      .from("content_drafts")
      .insert({
        organization_id: orgId,
        brand_id: input.brandId,
        channel: "social",
        theme_input: `Cron test ${input.titleSuffix}`,
        generated_text: "testo cron window",
        prompt_version: "v1",
        model_used: "test",
        tokens_in: 0,
        tokens_out: 0,
        cost_usd: 0,
        latency_ms: 0,
        status: "scheduled",
        approved_at: approvedAt,
        scheduled_at: scheduledAt,
        is_seed: input.isSeed,
      })
      .select("id")
      .single();
    if (error || !data) throw new Error(`Insert draft: ${error?.message}`);
    const id = (data as { id: string }).id;
    insertedDraftIds.push(id);
    return id;
  }

  it("rifiuta bozza scheduled 2 giorni fa (incidente 22/12)", async () => {
    const id = await insertDraft({
      brandId: brandEnabledId,
      scheduledHoursAgo: 48,
      isSeed: false,
      approved: true,
      titleSuffix: "48h ago",
    });
    const due = await listScheduledDue();
    expect(due.some((d) => d.draft.id === id)).toBe(false);
  });

  it("rifiuta bozza marcata is_seed anche se nella finestra", async () => {
    const id = await insertDraft({
      brandId: brandEnabledId,
      scheduledHoursAgo: 0.1, // 6 minuti fa (dentro finestra)
      isSeed: true,
      approved: true,
      titleSuffix: "seed",
    });
    const due = await listScheduledDue();
    expect(due.some((d) => d.draft.id === id)).toBe(false);
  });

  it("rifiuta bozza su brand con auto_publish_facebook_enabled=false", async () => {
    const id = await insertDraft({
      brandId: brandDisabledId,
      scheduledHoursAgo: 0.1,
      isSeed: false,
      approved: true,
      titleSuffix: "brand off",
    });
    const due = await listScheduledDue();
    expect(due.some((d) => d.draft.id === id)).toBe(false);
  });

  it("accetta bozza approved, non-seed, dentro finestra 30min, brand acceso", async () => {
    const id = await insertDraft({
      brandId: brandEnabledId,
      scheduledHoursAgo: 0.1, // 6 minuti fa, dentro finestra
      isSeed: false,
      approved: true,
      titleSuffix: "valida",
    });
    const due = await listScheduledDue();
    expect(due.some((d) => d.draft.id === id)).toBe(true);
  });
});
