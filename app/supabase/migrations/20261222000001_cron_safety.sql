-- Blocco AR hotfix CRITICAL: safety del cron publish esterno.
--
-- Incidente 2026-12-22 12:01: /api/cron/publish ha pubblicato 3 bozze con
-- scheduled_at di SETTIMANE/MESI fa, incluse 2 seed di ottobre con
-- numero di telefono finto. La finestra di `listScheduledDue` era
-- "scheduled_at <= now" senza lower bound e includeva dati seed.
--
-- Nuove regole (enforce DB + repo):
--  1) content_drafts.is_seed: flag "dato demo/seed, non pubblicare mai".
--  2) brands.auto_publish_facebook_enabled: interruttore per-marchio per
--     la pubblicazione automatica (OFF di default — RF-13.2 principle).
--  3) Flag come seed TUTTE le bozze con created_at < 2026-12-15:
--     prima di quella data si lavorava con seed, dopo cominciano i test
--     reali di Andrea. Approccio pragmatico: meglio false-seed (una vera
--     bozza marcata seed per errore, Andrea la rimette a mano) che
--     false-real (una seed pubblicata → come e' successo oggi).
--  4) Risana le 2 bozze orfane (pubblicate dal cron ma cancellate a mano
--     su FB) riportandole a stato pulito + mark is_seed.
--
-- Idempotente.

alter table public.content_drafts
  add column if not exists is_seed boolean not null default false;

create index if not exists content_drafts_is_seed_idx
  on public.content_drafts (is_seed)
  where is_seed = true;

comment on column public.content_drafts.is_seed is
  'Blocco AR: true = dato demo/seed, MAI pubblicare automaticamente. Impostato dai seed script + marcato retroattivamente per bozze create prima del 2026-12-15.';

alter table public.brands
  add column if not exists auto_publish_facebook_enabled boolean not null default false;

comment on column public.brands.auto_publish_facebook_enabled is
  'Blocco AR: interruttore per-marchio per il cron publish (ogni 5 min). OFF di default (RF-13.2 principle). L''Owner lo accende esplicitamente dopo aver verificato la lista "In uscita".';

-- Marca retroattivamente tutte le bozze "vecchie" come seed.
-- Cutoff: 2026-12-15 00:00 UTC (Andrea ha iniziato il testing prod intorno al 20/12).
update public.content_drafts
set is_seed = true
where is_seed = false
  and created_at < '2026-12-15T00:00:00Z';

-- Risana le 2 bozze pubblicate automaticamente dal cron il 2026-12-22 e
-- poi cancellate manualmente da Facebook. Lasciamo tracciabilita' nel
-- publish_error_message e nel flag is_seed (sono anche loro seed).
update public.content_drafts
set
  published_platform_post_id = null,
  published_permalink_url = null,
  publish_error_message =
    'Post cancellato manualmente da Facebook il 2026-12-22 dopo pubblicazione cron accidentale.',
  publish_error_code = 'MANUAL_REMOVED',
  is_seed = true
where id in (
  '004384ee-42bf-9e7d-290d-cf2ad6d34c1a',
  '9c781c2a-6c38-b474-5b1a-dd8167a9ffac'
);
