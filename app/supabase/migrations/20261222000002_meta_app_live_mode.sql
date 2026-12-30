-- Blocco AS: app Meta in Sviluppo = post invisibili al pubblico.
--
-- Scoperta 22/12/2026 sera: l'app Meta "Regia" (ID 30017691664501019) e'
-- in modalita' SVILUPPO. I post pubblicati tramite la sua Graph API sono
-- visibili solo agli amministratori dell'app, NON al pubblico. Il post
-- Lenny del 22/12 (109504874305540_1939907884809935) e' stato visto
-- solo dagli admin; quello che il pubblico vede e' una ripubblicazione
-- manuale da Business Suite.
--
-- Fix: flag persistito a livello ORG + guard nel core publisher.
-- Default FALSE (meglio bloccare che pubblicare invisibile).
-- Idempotente.

alter table public.organizations
  add column if not exists meta_app_live_mode boolean not null default false,
  add column if not exists meta_app_live_mode_updated_at timestamptz;

comment on column public.organizations.meta_app_live_mode is
  'Blocco AS: true quando l''Owner conferma che l''app Meta e'' passata in Live mode (App Review completata). FALSE blocca sia Pubblica ora sia il cron: il post sarebbe invisibile al pubblico.';
