-- One-shot cleanup di content_drafts generate PRIMA degli attuali guard
-- (placeholder in maiuscolo tra parentesi quadre + markdown ** rimasto nel
-- testo). Non altera bozze gia' approvate o pubblicate (rischio di
-- disallineamento con quanto pubblicato sui social).

-- 1) Markdown asterischi: strip **x** e *x* dentro generated_text
--    Solo bozze in stato "draft" per non toccare testi gia' approvati.
update content_drafts
   set generated_text = regexp_replace(
         regexp_replace(generated_text, '\*\*([^\n*]+)\*\*', '\1', 'g'),
         '(^|\W)\*([^\n*]+)\*(?!\*)', '\1\2', 'g'
       )
 where status = 'draft'
   and generated_text ~ '\*\*[^*]+\*\*';

-- 2) Placeholder [NOME STAZIONE] ecc: segna la bozza come rejected con
--    motivazione chiara. NON rimuoviamo il placeholder a mano — il testo
--    senza il dato reale rimarrebbe sconclusionato ("Vieni da noi in .").
--    Meglio: owner rigenera.
update content_drafts
   set status = 'rejected',
       rejection_reason = coalesce(
         rejection_reason,
         'Contiene segnaposti non compilati tra parentesi quadre (es. [NOME STAZIONE]). Rigenera dopo aver aggiornato il brand kit col dato reale.'
       ),
       rejected_at = coalesce(rejected_at, now())
 where status = 'draft'
   and generated_text ~ '\[[A-ZÀ-Ù][A-ZÀ-Ù0-9 _/-]{2,40}\]';
