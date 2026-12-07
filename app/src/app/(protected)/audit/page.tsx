import type { Metadata } from "next";

export const metadata: Metadata = { title: "Registro attività" };

import { notFound } from "next/navigation";
import { getSessionOrRedirect } from "@/lib/auth/session";
import { hasCapability } from "@/lib/auth/permissions";
import { getRecentAuditEvents } from "@/modules/m11-admin/public";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { HelpButton } from "@/components/help/help-button";

type ActorKind = "user" | "agent" | "system";

const ACTOR_LABELS: Record<ActorKind, string> = {
  user: "utente",
  agent: "agente",
  system: "sistema",
};

// Dizionario action → descrizione leggibile in italiano.
// Pattern: {attore} {verbo} {oggetto}. L'oggetto spesso viene dal target
// o da details. Fallback: mostra il codice originale.
const ACTION_LABELS: Record<string, string> = {
  // Brand
  "brand.created": "ha creato il marchio",
  "brand.updated": "ha aggiornato il marchio",
  "brand.archived": "ha archiviato il marchio",
  "brand.restored": "ha ripristinato il marchio",
  "brand.logo_uploaded": "ha caricato il logo del marchio",
  "brand.logo_removed": "ha rimosso il logo del marchio",
  // Brand kit
  "brand_kit.tone_updated": "ha aggiornato il tono di voce",
  "brand_kit.context_updated": "ha aggiornato il contesto strategico",
  "brand_kit.tone_examples_updated": "ha aggiornato gli esempi di tono",
  "brand_kit.image_settings_updated": "ha aggiornato lo stile immagini",
  "brand_kit.pillar_added": "ha aggiunto una rubrica",
  "brand_kit.pillar_removed": "ha rimosso una rubrica",
  "brand_kit.forbidden_word_added": "ha aggiunto una parola bandita",
  "brand_kit.forbidden_word_removed": "ha rimosso una parola bandita",
  // Content
  "editorial.draft_created": "ha generato una bozza",
  "editorial.draft_generated": "ha generato una bozza",
  "editorial.draft_approved": "ha approvato una bozza",
  "editorial.draft_rejected": "ha rifiutato una bozza",
  "editorial.draft_scheduled": "ha programmato una bozza",
  "editorial.draft_unscheduled": "ha tolto una bozza dal calendario",
  "editorial.draft_rescheduled": "ha spostato una bozza nel calendario",
  "editorial.draft_published": "ha segnato come pubblicata una bozza",
  "editorial.draft_deleted": "ha eliminato una bozza",
  "editorial.draft_text_edited": "ha modificato il testo di una bozza",
  "editorial.plan_batch_generated": "ha generato un piano editoriale",
  "editorial.topic_label_updated": "ha aggiornato il topic di una bozza",
  "editorial.recurrence_created": "ha creato una ricorrenza",
  "editorial.recurrence_updated": "ha modificato una ricorrenza",
  "editorial.recurrence_deleted": "ha eliminato una ricorrenza",
  "editorial.service_communication_generated": "ha generato un avviso rapido",
  "media.attached_to_draft": "ha allegato un media alla bozza",
  "media.detached_from_draft": "ha staccato il media dalla bozza",
  "media.uploaded": "ha caricato un media",
  "media.deleted": "ha eliminato un media",
  "media.caption_updated": "ha aggiornato la caption di un media",
  "media.tags_updated": "ha aggiornato i tag di un media",
  "media.template_generated": "ha generato un visual da template",
  "creatomate.render_succeeded": "visual Creatomate completato",
  "creatomate.render_failed": "render Creatomate fallito",
  // Reviews
  "reviews.draft_generated": "ha generato una risposta a recensione",
  "reviews.draft_rejected": "ha rifiutato la risposta generata",
  "reviews.draft_regenerated": "ha rigenerato la risposta",
  "reviews.approved": "ha approvato la risposta a recensione",
  // Loyalty / voucher
  "loyalty.voucher_issued": "ha emesso un voucher",
  "loyalty.voucher_redeemed": "ha riscattato un voucher",
  // Team
  "team.role_updated": "ha aggiornato il ruolo di un membro",
  "team.member_archived": "ha archiviato un membro",
  "team.member_restored": "ha ripristinato un membro",
  "team.member_invited": "ha invitato un membro",
  // Creatomate / Fal
  "creatomate.render_started": "ha avviato un render Creatomate",
  "creatomate.default_render_started": "ha avviato un visual Creatomate",
  "creatomate.render_recovered": "ha recuperato un render Creatomate",
  "creatomate.default_render_orphaned": "render Creatomate orfano (insert DB fallito)",
  "media.ai_variant_saved": "ha salvato un'immagine AI",
  "media.kontext_edit_saved": "ha modificato un'immagine con AI",
  "lora.training_started": "ha avviato l'addestramento stile (LoRA)",
  "lora.training_succeeded": "addestramento stile completato",
  "lora.cleared": "ha rimosso il LoRA attivo",
  // Governance / provider
  "media_provider.upserted": "ha configurato un provider media",
  "media_provider.archived": "ha archiviato un provider media",
  // Contatti
  "contacts.contact_created": "ha creato un contatto",
  "contacts.contact_updated": "ha aggiornato un contatto",
  "contacts.contact_archived": "ha archiviato un contatto",
  "contacts.contact_restored": "ha ripristinato un contatto",
  "contacts.consent_updated": "ha aggiornato un consenso",
  "contacts.vehicle_added": "ha aggiunto un veicolo",
  "contacts.vehicle_deleted": "ha rimosso un veicolo",
  "contacts.duplicate_merged": "ha unito duplicati contatto",
  // Catalogo / prodotti
  "catalog.product_created": "ha creato un prodotto",
  "catalog.product_updated": "ha modificato un prodotto",
  "catalog.product_archived": "ha archiviato un prodotto",
  "catalog.product_restored": "ha ripristinato un prodotto",
  "catalog.price_recorded": "ha aggiornato il prezzo",
  "catalog.margin_updated": "ha aggiornato il margine minimo",
  // Media AI (fal)
  "media.ai_previews_generated": "ha generato anteprime AI",
  // Robot assistente
  "robot.explainFeature": "ha consultato la guida assistente",
  "robot.action_confirmed": "ha confermato un'azione dall'assistente",
  "robot.action_cancelled": "ha annullato un'azione dall'assistente",
  // Campagne
  "campaign.created": "ha creato una campagna",
  "campaign.updated": "ha modificato una campagna",
  "campaign.launched": "ha lanciato una campagna",
  "campaign.marked_sent": "ha marcato una campagna come inviata",
  // Segmenti
  "segment.created": "ha creato un segmento",
  "segment.updated": "ha modificato un segmento",
  "segment.archived": "ha archiviato un segmento",
  // Signup pubblico
  "signup.received": "iscrizione dal pubblico ricevuta",
  "signup.landing_created": "ha creato una landing di iscrizione",
  // Partner / fornitori
  "supplier.created": "ha aggiunto un fornitore",
  "supplier.updated": "ha aggiornato un fornitore",
  "supplier.consent_toggled": "ha aggiornato l'assenso di un fornitore",
  "supply.partner_created": "ha creato un fornitore",
  "supply.partner_updated": "ha aggiornato un fornitore",
  "supply.partner_archived": "ha archiviato un fornitore",
  "supply.partner_restored": "ha ripristinato un fornitore",
  "supply.consent_updated": "ha aggiornato l'assenso di un fornitore",
  "reviews.manual_inserted": "ha aggiunto una recensione",
  "partner.restaurant_updated": "ha aggiornato un ristorante partner",
  // Zone / governance
  "zones.blackout_started": "ha avviato un blackout zona",
  "zones.blackout_ended": "ha chiuso un blackout zona",
  "governance.advertising_budget_updated": "ha aggiornato il tetto advertising",
  // Recensioni (manuali e flussi gravi)
  "reviews.serious_resolved": "ha risolto un caso grave",
  "reviews.serious_opened": "ha aperto un caso grave",
  // Outreach / campagne
  "outreach.campaign_created": "ha creato una campagna",
  "outreach.campaign_updated": "ha modificato una campagna",
  "outreach.campaign_cancelled": "ha annullato una campagna",
  "outreach.campaign_launched": "ha lanciato una campagna",
  // Media AI
  "media.ai_video_submitted": "ha avviato un video AI",
  "media.ai_video_succeeded": "video AI completato",
  "media.ai_video_failed": "video AI fallito",
};

// Fallback per codici non tradotti: genera una frase italiana dal codice
// invece di mostrare il raw (es. "supply.foo" -> "ha fatto qualcosa su foo").
function fallbackLabel(action: string): string {
  // Prendi l'ultimo segmento e trasformalo in italiano semi-leggibile.
  const last = action.split(".").pop() ?? action;
  const words = last.replace(/_/g, " ").toLowerCase();
  return `ha eseguito un'azione (${words})`;
}

const UUID_RE_AUDIT = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function describeAction(
  action: string,
  details: Record<string, unknown> | null,
  target: string | null,
): string {
  const label = ACTION_LABELS[action] ?? fallbackLabel(action);
  // Prova a ricavare un nome significativo dai details. Niente UUID: se
  // l'unica cosa che abbiamo e' un uuid, meglio nessun suffisso che il
  // "— ad8a5d20-..." (tecnico, non utile all'utente).
  const d = details ?? {};
  const candidates = [
    typeof d["themeInput"] === "string" ? d["themeInput"] : null,
    typeof d["brandSlug"] === "string" ? d["brandSlug"] : null,
    typeof d["name"] === "string" ? d["name"] : null,
    typeof d["email"] === "string" ? d["email"] : null,
    typeof d["displayName"] === "string" ? d["displayName"] : null,
    typeof d["slug"] === "string" ? d["slug"] : null,
    typeof d["title"] === "string" ? d["title"] : null,
  ];
  // Target fallback SOLO se la parte dopo il colon NON e' un UUID.
  if (target && target.includes(":")) {
    const after = target.split(":").slice(1).join(":").trim();
    if (after && !UUID_RE_AUDIT.test(after)) {
      candidates.push(after);
    }
  }
  const named = candidates.find((v): v is string => typeof v === "string" && v.trim().length > 0);
  if (!named) return label;
  // Snippet pulito (max 60 char, no newlines).
  const snippet = named.replace(/\s+/g, " ").trim().slice(0, 60);
  return `${label} — ${snippet}`;
}

function formatTimestamp(iso: string): string {
  return new Date(iso).toLocaleString("it-IT", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

export default async function AuditPage({
  searchParams,
}: {
  searchParams: Promise<{ actor?: string }>;
}) {
  const session = await getSessionOrRedirect();
  if (!hasCapability(session.role, "audit.read")) notFound();

  const params = await searchParams;
  const actorFilter = params.actor;

  const events = await getRecentAuditEvents(session.organizationId, 50);
  const filtered =
    actorFilter && ["user", "agent", "system"].includes(actorFilter)
      ? events.filter((e) => e.actor_kind === actorFilter)
      : events;

  return (
    // overflow-x-hidden per evitare scroll ~18px da tabella con colonne JSON lunghe
    <div className="space-y-6 overflow-x-hidden">
      <header>
        <div className="flex items-start justify-between gap-3">
          <h1 className="font-serif text-3xl font-semibold text-text">Registro attività</h1>
          <HelpButton pageKey="audit" />
        </div>
        <p className="mt-1 text-sm text-text-muted">
          Traccia di ogni azione umana e agente. Append-only garantito in DB.
        </p>
      </header>

      <div className="flex items-center gap-3">
        <form className="flex items-center gap-2">
          <label htmlFor="actor" className="text-sm text-text-muted">
            Filtro attore:
          </label>
          <select
            id="actor"
            name="actor"
            defaultValue={actorFilter ?? ""}
            className="rounded-md border border-border bg-surface px-3 py-1.5 text-sm"
          >
            <option value="">Tutti</option>
            <option value="user">Utenti</option>
            <option value="agent">Agenti</option>
            <option value="system">Sistema</option>
          </select>
          <button
            type="submit"
            className="rounded-md bg-primary px-3 py-1.5 text-sm text-white hover:bg-primary-hover"
          >
            Applica
          </button>
        </form>
        <span className="text-xs text-text-muted">
          {filtered.length} di {events.length} eventi (ultimi 50)
        </span>
      </div>

      <div className="overflow-x-auto rounded-lg border border-border bg-surface">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Timestamp</TableHead>
              <TableHead>Attore</TableHead>
              <TableHead>Cosa è successo</TableHead>
              <TableHead>Dettagli</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {filtered.length === 0 ? (
              <TableRow>
                <TableCell colSpan={4} className="text-center text-text-muted">
                  Nessun evento nel log per il filtro corrente.
                </TableCell>
              </TableRow>
            ) : (
              filtered.map((e) => (
                <TableRow key={e.id}>
                  <TableCell className="whitespace-nowrap text-xs text-text-muted">
                    {formatTimestamp(e.created_at)}
                  </TableCell>
                  <TableCell>
                    <span className="rounded-full border border-border bg-surface-muted px-2 py-0.5 text-xs">
                      {ACTOR_LABELS[e.actor_kind]}
                    </span>
                  </TableCell>
                  <TableCell className="text-sm text-text">
                    {/* Il codice tecnico resta visibile SOLO come title attribute
                     (tooltip al hover) — niente colonna dedicata. UUID e id
                     interni non sono mostrati. */}
                    <span title={e.action}>
                      {describeAction(
                        e.action,
                        (e.details ?? null) as Record<string, unknown> | null,
                        e.target,
                      )}
                    </span>
                  </TableCell>
                  <TableCell>
                    {Object.keys(e.details).length === 0 ? (
                      <span className="text-text-muted">—</span>
                    ) : (
                      <details>
                        <summary className="cursor-pointer text-xs text-primary hover:underline">
                          Dettagli
                        </summary>
                        <pre className="mt-2 max-w-xs overflow-x-auto rounded bg-surface-muted p-2 text-xs">
                          {JSON.stringify(e.details, null, 2)}
                        </pre>
                      </details>
                    )}
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}
