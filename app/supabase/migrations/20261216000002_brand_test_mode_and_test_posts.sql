-- Blocco AM (Modalità test pubblicazione):
-- 1) brands.test_mode_enabled: interruttore per-brand. Default false.
--    Quando true: le publish Facebook vanno con published=false (visibili
--    solo agli admin della Pagina negli strumenti di pubblicazione);
--    Instagram non pubblica davvero (simulazione log).
-- 2) meta_test_posts: traccia i post FB creati in modalità test, così
--    il pulsante "Elimina post di test" sa cosa cancellare via Graph API.
--
-- Idempotente.

alter table public.brands
  add column if not exists test_mode_enabled boolean not null default false;

comment on column public.brands.test_mode_enabled is
  'Blocco AM: se true, publishDraftInTestMode pubblica FB con published=false e simula IG. Toggle manuale Owner.';

create table if not exists public.meta_test_posts (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  brand_id uuid not null references public.brands(id) on delete cascade,
  draft_id uuid references public.content_drafts(id) on delete set null,
  platform text not null check (platform in ('facebook', 'instagram')),
  -- Per facebook: {page_id}_{post_id} restituito da Graph API feed POST.
  -- Per instagram: null (non pubblichiamo davvero in test mode).
  platform_post_id text,
  simulated boolean not null default false,
  caption_preview text,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id) on delete set null,
  deleted_at timestamptz,
  constraint meta_test_posts_platform_simulated_coherent
    check (
      (platform = 'facebook' and simulated = false and platform_post_id is not null)
      or (platform = 'instagram' and simulated = true and platform_post_id is null)
    )
);

create index if not exists meta_test_posts_org_brand_idx
  on public.meta_test_posts (organization_id, brand_id, created_at desc);
create index if not exists meta_test_posts_active_idx
  on public.meta_test_posts (brand_id, deleted_at)
  where deleted_at is null;

alter table public.meta_test_posts enable row level security;
-- Nessuna policy: denial-by-default. Si accede solo via service_role.

comment on table public.meta_test_posts is
  'Blocco AM: post FB creati in modalità test (published=false). Il bottone "Elimina post di test" li cancella via Graph API.';
