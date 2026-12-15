-- Blocco AJ: tetti di spesa AI predefiniti per org senza configurazione.
-- Per ogni organizzazione esistente, se NON esiste un budget per la
-- categoria, lo creiamo col valore predefinito consigliato + avviso 80%.
-- Idempotente: skip se gia' presente.
--
-- Valori proposti (listino 2026-12):
--   fal:        60 USD/mese  (Veo 3.1 8s = 3.20 USD, immagini Imagen 0.06 USD)
--   creatomate: 30 USD/mese  (reel + spot 15s = ~0.30 USD cadauno)
--   gemini:     10 USD/mese  (generazione testi + suggerimenti prompt)
--   voyage:      5 USD/mese  (embeddings opzionali)
--
-- L'owner puo' modificare i valori in Impostazioni → Tetti di spesa AI
-- (quando esisterà la UI). Oggi via UPDATE manuale su ai_spend_budgets.

insert into public.ai_spend_budgets
  (organization_id, category, monthly_cap_usd, alert_threshold_percent, is_active)
select o.id, 'fal', 60.0, 80, true
from public.organizations o
where not exists (
  select 1 from public.ai_spend_budgets b
  where b.organization_id = o.id and b.category = 'fal'
);

insert into public.ai_spend_budgets
  (organization_id, category, monthly_cap_usd, alert_threshold_percent, is_active)
select o.id, 'creatomate', 30.0, 80, true
from public.organizations o
where not exists (
  select 1 from public.ai_spend_budgets b
  where b.organization_id = o.id and b.category = 'creatomate'
);

insert into public.ai_spend_budgets
  (organization_id, category, monthly_cap_usd, alert_threshold_percent, is_active)
select o.id, 'gemini', 10.0, 80, true
from public.organizations o
where not exists (
  select 1 from public.ai_spend_budgets b
  where b.organization_id = o.id and b.category = 'gemini'
);

insert into public.ai_spend_budgets
  (organization_id, category, monthly_cap_usd, alert_threshold_percent, is_active)
select o.id, 'voyage', 5.0, 80, true
from public.organizations o
where not exists (
  select 1 from public.ai_spend_budgets b
  where b.organization_id = o.id and b.category = 'voyage'
);
