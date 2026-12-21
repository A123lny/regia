-- Blocco AO hardening: lock ottimistico per publishing FB.
--
-- Senza questo, due esecuzioni concorrenti del cron publisher (o del
-- bottone "Pubblica ora" contemporaneo al cron) possono pubblicare 2
-- volte lo stesso draft su FB: entrambi leggono published_platform_post_id
-- NULL, entrambi chiamano Meta POST /feed, risultato = 2 post reali.
--
-- publish_locked_at marca "qualcuno ha preso in carico questa bozza, non
-- toccarla". TTL 5 min: se il worker crasha dopo il lock ma prima di
-- markOutcome, il lock scade e un'altra esecuzione può tentare.
-- Idempotente.

alter table public.content_drafts
  add column if not exists publish_locked_at timestamptz;

comment on column public.content_drafts.publish_locked_at is
  'Lock ottimistico per publishing Facebook. Settato dal claim atomico (claimDraftForFacebookPublish). TTL 5 min: scaduto permette retry.';
