-- Blocco AI (FASE 3): aggiunge address + phone al brand per lo Spot 15s
-- premium (closing scene "logo + CTA + address/phone"). Opzionali: senza
-- questi campi, la closing scene salta la riga contatti.
-- Idempotente: add column if not exists.

alter table public.brands
  add column if not exists address text;

alter table public.brands
  add column if not exists phone text;

comment on column public.brands.address is
  'Indirizzo fisico mostrato nella closing scene degli Spot/Reel. Opzionale.';
comment on column public.brands.phone is
  'Numero di telefono mostrato nella closing scene degli Spot/Reel. Opzionale.';
