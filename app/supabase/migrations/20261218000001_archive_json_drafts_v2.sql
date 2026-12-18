-- Blocco AN round 3: ri-archivia TUTTE le bozze con generated_text JSON
-- grezzo (object o array). La migrazione precedente 20261217000001 usava
-- regex ~ '^\{' che con trim() non copre casi:
--  - testo con whitespace/newline prefix "\n\n{..."
--  - testo che inizia con "["
--  - testo con ```json ... ``` (fenced code block)
-- Qui pattern piu' lasco: primo carattere non-whitespace è { o [ o la
-- stringa contiene uno dei pattern JSON tipici.
-- Includiamo ANCHE status='published' perche' Andrea segnala garbage
-- visibile in "Contenuti Officina" (che mostra anche i published).
-- Idempotente: salta righe già rejected.

update public.content_drafts
set
  status = 'rejected',
  rejected_at = coalesce(rejected_at, now()),
  rejection_reason = coalesce(
    nullif(rejection_reason, ''),
    'Bozza di test con testo JSON grezzo — archiviata automaticamente (Blocco AN round 3, 18-12-26).'
  )
where
  status != 'rejected'
  and generated_text is not null
  and length(trim(generated_text)) >= 10
  and (
    -- primo char non-whitespace e' { o [
    trim(generated_text) ~ '^[\{\[]'
    -- oppure pattern JSON tipico nell'intera stringa (title+content tipo)
    or generated_text ~ '"(title|content|body|text|message|caption)"\s*:'
    -- oppure fenced JSON ```json{...}```
    or trim(generated_text) ~ '^```json'
  );
