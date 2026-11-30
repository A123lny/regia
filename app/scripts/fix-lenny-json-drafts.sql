-- I 6 post Lenny del 23/11 hanno generated_text troncato a ~118 char
-- (JSON incompleto, generazione interrotta mid-stream). Non c'e' il testo
-- del post, solo l'inizio del JSON. Sostituiamo con un placeholder in
-- italiano che indichi chiaramente che la bozza va rigenerata.

update content_drafts
   set generated_text = concat(
     '[Bozza incompleta: generazione interrotta il 23/11. ',
     'Rigenerala dal menù Contenuti → Nuovo contenuto con questo tema: "',
     theme_input,
     '"]'
   ),
       status = 'rejected',
       rejection_reason = 'Generazione AI interrotta mid-stream (JSON incompleto a 118 char). Rigenera.',
       rejected_at = coalesce(rejected_at, now())
 where generated_text like '{%'
   and generated_text like '%"post"%'
   and length(generated_text) < 1000;
