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
  limit: z.number().int().min(1).max(200).optional().default(100),
});

export const listScheduledContentTool: RobotTool = {
  name: "listScheduledContent",
  description:
    "Lista i contenuti editoriali (post social, email, SMS) dell'organizzazione per stato. " +
    "Default: 'scheduled' = contenuti in coda per essere pubblicati. " +
    "Altri stati utili: 'draft' (bozze da approvare), 'approved' (approvati non ancora schedulati), 'published'. " +
    "brandSlug opzionale: filtra per marchio (es. 'lenny-stazione'). Default: tutti i marchi dell'organizzazione. " +
    "Il campo `total` nella risposta e' il NUMERO TOTALE di contenuti che soddisfano il filtro: usalo come fonte di verita' quando l'utente chiede quanti ce ne sono. " +
    "Max 200 risultati (default 100). SOLO lettura — non pubblica nulla.",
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
        maximum: 200,
        description: "Numero massimo di risultati (default 100).",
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
    return {
      status: parsed.data.status,
      ...(parsed.data.brandSlug && { brandSlug: parsed.data.brandSlug }),
      total: rows.length,
      drafts: rows.map((d) => ({
        id: d.id,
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
