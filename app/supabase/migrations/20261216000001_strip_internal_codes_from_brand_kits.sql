-- Blocco AL (round correzioni 16-12): rimuovi i codici interni di capitolato
-- (RN-xx, RF-x.yz) dai campi testuali di brand_kits visibili all'utente.
-- Esempio: "Cadenza di comunicazione quotidiana (RN-34)" -> "Cadenza di
-- comunicazione quotidiana".
--
-- Idempotente: regexp_replace con pattern specifico, se gia' rimossi
-- non cambia nulla.
--
-- Campi affected: tone_of_voice, strategic_purpose, strategic_year_goal,
-- strategic_direction.
--
-- Pattern catturato (in ordine, piu' specifico prima):
--   " (RN-xx)"       → ""     es. "(RN-34)" / "(RN-61)"
--   " (RF-x.yz)"     → ""     es. "(RF-6.17)"
--   " (RN-xx, RN-yy)" → ""    varianti multi-codice
--   residui ", RN-xx)" o similari vanno puliti separatamente.
--
-- Nota: non tocchiamo i documenti in docs/*.md ne' i campi internal come
-- discount_forbidden_reason — quelli servono all'Owner e al Robot come
-- traccia audit, non sono visibili nella UI brand kit.

update public.brand_kits
set
  tone_of_voice = regexp_replace(
    coalesce(tone_of_voice, ''),
    '\s*\((R[NF]-[0-9]+(\.[0-9]+)?(?:,\s*R[NF]-[0-9]+(\.[0-9]+)?)*)\)',
    '',
    'g'
  ),
  strategic_purpose = regexp_replace(
    coalesce(strategic_purpose, ''),
    '\s*\((R[NF]-[0-9]+(\.[0-9]+)?(?:,\s*R[NF]-[0-9]+(\.[0-9]+)?)*)\)',
    '',
    'g'
  ),
  strategic_year_goal = regexp_replace(
    coalesce(strategic_year_goal, ''),
    '\s*\((R[NF]-[0-9]+(\.[0-9]+)?(?:,\s*R[NF]-[0-9]+(\.[0-9]+)?)*)\)',
    '',
    'g'
  ),
  strategic_direction = regexp_replace(
    coalesce(strategic_direction, ''),
    '\s*\((R[NF]-[0-9]+(\.[0-9]+)?(?:,\s*R[NF]-[0-9]+(\.[0-9]+)?)*)\)',
    '',
    'g'
  )
where
  tone_of_voice ~ 'R[NF]-[0-9]'
  or strategic_purpose ~ 'R[NF]-[0-9]'
  or strategic_year_goal ~ 'R[NF]-[0-9]'
  or strategic_direction ~ 'R[NF]-[0-9]';
