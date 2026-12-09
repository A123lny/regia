// RN-robot: tool listScheduledContent — contenuti editoriali in coda.

import { z } from "zod";
import { listContentDraftsByStatus, type ContentDraftStatus } from "@/modules/m03-editorial/public";
import { getBrandBySlug } from "@/modules/m02-brand/public";
import type { RobotTool } from "./tool-types";

const InputSchema = z.object({
  status: z
    .enum(["draft", "approved", "rejected", "scheduled", "published"])
    .optional()
    .default("scheduled"),
  brandSlug: z.string().optional(),
  limit: z.number().int().min(1).max(500).optional().default(500),
});

export const listScheduledContentTool: RobotTool = {
  name: "listScheduledContent",
  description:
    "Lista i contenuti editoriali (post social, email, SMS) dell'organizzazione per stato. " +
    "Default: 'scheduled' = contenuti in coda per essere pubblicati. " +
    "Altri stati utili: 'draft' (bozze da approvare), 'approved' (approvati non ancora schedulati), 'published'. " +
    "brandSlug opzionale: filtra per marchio (es. 'lenny-stazione'). Default: tutti i marchi. " +
    "La risposta contiene: `total` (numero totale che soddisfa il filtro), " +
    "`exactCount` (true se non troncato dal limit — se true, `total` è il conteggio reale), " +
    "`oldest` (la bozza più vecchia per created_at), `newest` (la più recente). " +
    "USA SEMPRE `total` come numero quando l'utente chiede quante ce ne sono, e " +
    "`oldest.createdAt` quando chiede quale sia la più vecchia. " +
    "Max 500 risultati (default 500, cosi' il conteggio e' sempre esatto per volumi F1). " +
    "SOLO lettura — non pubblica nulla.",
  input_schema: {
    type: "object",
    properties: {
      status: {
        type: "string",
        enum: ["draft", "approved", "rejected", "scheduled", "published"],
        description: "Stato dei contenuti da elencare (default 'scheduled').",
      },
      brandSlug: {
        type: "string",
        description:
          "Slug del marchio per filtrare (es. 'lenny-stazione'). Omettilo per cross-marchio.",
      },
      limit: {
        type: "integer",
        minimum: 1,
        maximum: 500,
        description: "Numero massimo di risultati (default 500).",
      },
    },
    additionalProperties: false,
  },
  requiredCapability: null,
  kind: "read",
  execute: async (rawInput, ctx) => {
    const parsed = InputSchema.safeParse(rawInput ?? {});
    if (!parsed.success) {
      return { error: "input_invalido", details: parsed.error.message };
    }
    let brandId: string | undefined;
    if (parsed.data.brandSlug) {
      const brand = await getBrandBySlug(ctx.session.organizationId, parsed.data.brandSlug);
      if (!brand) {
        return {
          error: "brand_non_trovato",
          message: `Nessun marchio con slug "${parsed.data.brandSlug}".`,
        };
      }
      brandId = brand.id;
    }
    const rows = await listContentDraftsByStatus(
      ctx.session.organizationId,
      parsed.data.status as ContentDraftStatus,
      parsed.data.limit,
      brandId,
    );
    // Ordina per createdAt ASC (piu' vecchi prima): il repo gia' ritorna
    // ordinato DESC, quindi riordiniamo lato tool per esporre oldest/newest
    // deterministici.
    const sorted = [...rows].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    const oldest = sorted[0];
    const newest = sorted[sorted.length - 1];
    const exactCount = rows.length < parsed.data.limit;
    return {
      status: parsed.data.status,
      ...(parsed.data.brandSlug && { brandSlug: parsed.data.brandSlug }),
      total: rows.length,
      exactCount,
      oldest: oldest
        ? {
            id: oldest.id,
            createdAt: oldest.createdAt,
            brand: oldest.brandDisplayName,
            themeInput: oldest.themeInput,
          }
        : null,
      newest: newest
        ? {
            id: newest.id,
            createdAt: newest.createdAt,
            brand: newest.brandDisplayName,
            themeInput: newest.themeInput,
          }
        : null,
      drafts: sorted.map((d) => ({
        id: d.id,
        createdAt: d.createdAt,
        brand: d.brandDisplayName,
        channel: d.channel,
        scheduledAt: d.scheduledAt,
        themeInput: d.themeInput,
        textExcerpt: d.generatedText?.slice(0, 200),
        topicLabel: d.topicLabel,
      })),
    };
  },
};
