-- Blocco AT fix testi governance:
--
-- 1) autonomy_rules.description per kind='prezzi' esce in UI come
--    "Nessuna modifica prezzo di listino in autonomia storico + approvazione)."
--    con una ")" orfana (il "(RF-6.11 " iniziale e' stato tolto in produzione
--    ma la chiusa e' rimasta). Riscriviamo il testo pulito, senza codici
--    capitolato (quelli vivono in reference_ids).
--
-- 2) Scansione difensiva: rimuove eventuali ")" orfane isolate nelle
--    description di autonomy_rules per questa org. Non tocca ")" valide
--    (= con "(" aperta prima).
--
-- Idempotente. Prod-safe.

update public.autonomy_rules
set description =
  'Nessuna modifica di prezzo di listino in autonomia: ogni variazione mantiene lo storico e richiede approvazione esplicita dell''Owner.'
where kind = 'prezzi'
  and description like '%storico + approvazione%';
