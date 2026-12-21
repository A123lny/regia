-- Blocco AO hotfix: pubblicazione istantanea di una bozza approvata
-- (senza schedule) stava violando il check publish_has_timestamp che
-- richiedeva anche scheduled_at IS NOT NULL. Caso reale: bozza Lenny
-- 2431394d-... pubblicata su FB ma non salvabile localmente perche'
-- approved senza mai essere stata schedulata.
--
-- Nuovo invariante (RS-3): published richiede published_at valorizzato;
-- scheduled_at puo' essere null (publish istantaneo). Idempotente.

ALTER TABLE content_drafts
  DROP CONSTRAINT IF EXISTS publish_has_timestamp;

ALTER TABLE content_drafts
  ADD CONSTRAINT publish_has_timestamp
    CHECK (status <> 'published' OR published_at IS NOT NULL);
