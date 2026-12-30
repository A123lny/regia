-- Blocco AT: colonna dedicata per la data di rimozione manuale da Facebook.
--
-- Prima: la data della rimozione era dentro la stringa publish_error_message
-- ("Post cancellato manualmente da Facebook il 2026-12-22 ..."). Scomoda
-- da renderizzare pulita in UI. Ora: colonna timestamptz dedicata.
--
-- Idempotente. Popola retroattivamente le 3 bozze note dell'incidente.

alter table public.content_drafts
  add column if not exists manually_removed_at timestamptz;

comment on column public.content_drafts.manually_removed_at is
  'Blocco AT: data di rimozione manuale da Facebook. Impostata via markDraftFacebookOutcome quando publish_error_code=MANUAL_REMOVED. Se null e publish_error_code=MANUAL_REMOVED, la rimozione e'' avvenuta prima dell''introduzione di questa colonna.';

-- Popola le 3 bozze dell'incidente 22/12/2026 12:01 (tutte cancellate a mano
-- lo stesso giorno). Solo quelle gia' marcate MANUAL_REMOVED senza timestamp.
update public.content_drafts
set manually_removed_at = '2026-12-22T00:00:00Z'
where publish_error_code = 'MANUAL_REMOVED'
  and manually_removed_at is null;
