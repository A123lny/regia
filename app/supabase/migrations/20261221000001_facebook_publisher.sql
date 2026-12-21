-- Blocco AO: pubblicazione automatica Facebook (M05 publisher mini-step).
--
-- Estende content_drafts con 5 colonne che tracciano la pubblicazione su
-- Meta (per adesso Facebook; Instagram verra' aggiunto con un flag brand).
-- La publish e' idempotente: se published_platform_post_id esiste, skip.
--
-- Campi:
--   published_platform_post_id → ID post FB (/{page_id}_{post_id})
--   published_permalink_url    → URL "Vedi su Facebook"
--   publish_error_code         → codice numerico Graph (es. 190, 100, 200)
--   publish_error_message      → messaggio esatto Meta
--   published_in_test          → true se e' un post di test (published=false)
--
-- Idempotente.

alter table public.content_drafts
  add column if not exists published_platform_post_id text,
  add column if not exists published_permalink_url text,
  add column if not exists publish_error_code text,
  add column if not exists publish_error_message text,
  add column if not exists published_in_test boolean not null default false;

create index if not exists content_drafts_published_post_idx
  on public.content_drafts (published_platform_post_id)
  where published_platform_post_id is not null;

-- Toggle Instagram per brand: predisposto ma disabilitato di default.
alter table public.brands
  add column if not exists instagram_publish_enabled boolean not null default false;

comment on column public.content_drafts.published_platform_post_id is
  'ID del post Facebook (formato {page_id}_{post_id}) restituito da Graph API alla pubblicazione.';
comment on column public.content_drafts.published_in_test is
  'True se il post e'' stato pubblicato in Modalita'' test (published=false lato FB).';
comment on column public.brands.instagram_publish_enabled is
  'Blocco AO: se false, il publisher skippa Instagram per questo marchio. Default false — abilitare quando IG e'' pronto.';
