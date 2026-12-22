-- Blocco AP: fondamenta Meta Ads.
--
-- Colonne che aggiungiamo (idempotente):
--
-- 1) organizations: tetto per singola sponsorizzata + interruttore STOP globale.
--    Il tetto MENSILE per marchio e' gia' in advertising_budgets (M13, RF-13.1),
--    non duplichiamo. Il tetto PER SINGOLA sponsorizzata e' nuovo: regola
--    "una sola campagna non puo' costare piu' di X euro".
--
-- 2) brands: zone geografiche consentite per advertising.
--    - ads_geo_mode: "sm_only" (solo San Marino) oppure "sm_radius" (SM + raggio
--      intorno al punto vendita). Default sm_only per prudenza.
--    - ads_geo_radius_max_km: raggio massimo consentito in km (solo per sm_radius).
--      Owner lo decide; cap duro 40 km lato applicativo.
--    - ads_geo_center_lat/lng: coordinate del punto vendita (per sm_radius).
--      Compilati manualmente dall'Owner (deriveranno da brand.address via
--      Google Places in versione futura).
--    - ads_geo_only_residents: true = location_types ["home"], false = ["home","recent"].
--    Server rifiuta qualsiasi targeting fuori dalla zona (vedi m14-ads/public).
--
-- RS-3: tutti i default sono "chiuso di default" (SM only, no spesa, stop OFF
-- ma ricordo che RF-13.2 ha advertising_budgets.enabled=false di default).

alter table public.organizations
  add column if not exists ads_single_campaign_cap_cents integer not null default 15000, -- 150,00 €
  add column if not exists ads_max_duration_days integer not null default 14,
  add column if not exists ads_global_stop_enabled boolean not null default false,
  add column if not exists ads_global_stop_at timestamptz,
  add column if not exists ads_global_stop_reason text;

comment on column public.organizations.ads_single_campaign_cap_cents is
  'Blocco AP: tetto in cents per singola sponsorizzata Meta Ads. Default 15000 (150€). Modificabile solo Owner.';
comment on column public.organizations.ads_max_duration_days is
  'Blocco AP: durata massima in giorni di una singola sponsorizzata Meta. Default 14. Cap duro.';
comment on column public.organizations.ads_global_stop_enabled is
  'Blocco AP: quando true, nessuna campagna puo partire; quelle attive vengono messe in PAUSED dal batch.';

alter table public.brands
  add column if not exists ads_geo_mode text not null default 'sm_only',
  add column if not exists ads_geo_radius_max_km integer not null default 15,
  add column if not exists ads_geo_center_lat double precision,
  add column if not exists ads_geo_center_lng double precision,
  add column if not exists ads_geo_only_residents boolean not null default false;

alter table public.brands
  add constraint brands_ads_geo_mode_check
    check (ads_geo_mode in ('sm_only', 'sm_radius'));

alter table public.brands
  add constraint brands_ads_geo_radius_check
    check (ads_geo_radius_max_km between 1 and 40);

-- Se ads_geo_mode = sm_radius, DEVE avere lat e lng impostati. Niente raggio
-- senza centro (altrimenti il server rifiuterebbe comunque la creazione campagna).
alter table public.brands
  add constraint brands_ads_geo_center_required_for_radius
    check (
      ads_geo_mode = 'sm_only'
      OR (ads_geo_center_lat is not null AND ads_geo_center_lng is not null)
    );

comment on column public.brands.ads_geo_mode is
  'Blocco AP: zona consentita per Meta Ads. sm_only=Solo San Marino, sm_radius=SM+raggio km intorno al punto vendita.';
comment on column public.brands.ads_geo_radius_max_km is
  'Blocco AP: raggio massimo km che l''Owner puo scegliere al momento della sponsorizzata. Cap 1..40.';
comment on column public.brands.ads_geo_only_residents is
  'Blocco AP: true=target solo residenti (location_types [\"home\"]), false=residenti+presenti ([\"home\",\"recent\"]).';
