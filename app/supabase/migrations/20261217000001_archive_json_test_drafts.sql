-- Blocco AN round 2: archivia le bozze di test il cui generated_text è
-- JSON grezzo (es. "{\"title\":...,...}"). Capita quando un adapter di
-- generazione testi ha restituito il JSON invece del testo estratto dai
-- campi. Sono bozze inutilizzabili nella UI, occupano lo slot in
-- Bozze/Archivio/Contenuti.
--
-- Criterio match: generated_text inizia con "{" (eventualmente dopo spazi
-- bianchi) ed è lungo almeno 10 caratteri. Non tocchiamo bozze già
-- rejected/published.
--
-- Operazione: status = 'rejected' + rejection_reason settato.
-- Idempotente: skip righe già rejected.

update public.content_drafts
set
  status = 'rejected',
  rejected_at = now(),
  rejection_reason = coalesce(
    nullif(rejection_reason, ''),
    'Bozza di test con testo JSON grezzo — archiviata automaticamente (Blocco AN 17-12-26).'
  )
where
  status not in ('rejected', 'published')
  and generated_text is not null
  and length(trim(generated_text)) >= 10
  and trim(generated_text) ~ '^\{';
