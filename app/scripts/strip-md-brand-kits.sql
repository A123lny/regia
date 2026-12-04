-- Rimuove tutti i doppi asterischi (** grassetto markdown) dai campi testuali
-- di brand_kits e brand_sensitive_topics. Idempotente.
-- Versione nuclear: anche asterischi spaiati/orfani vengono tolti.

update brand_kits
   set tone_of_voice = replace(tone_of_voice, '**', ''),
       strategic_purpose = replace(strategic_purpose, '**', ''),
       strategic_year_goal = replace(strategic_year_goal, '**', ''),
       strategic_direction = replace(strategic_direction, '**', '')
 where position('**' in coalesce(tone_of_voice, '')) > 0
    or position('**' in coalesce(strategic_purpose, '')) > 0
    or position('**' in coalesce(strategic_year_goal, '')) > 0
    or position('**' in coalesce(strategic_direction, '')) > 0;

update brand_sensitive_topics
   set note = replace(note, '**', ''),
       topic = replace(topic, '**', '')
 where position('**' in coalesce(note, '')) > 0
    or position('**' in coalesce(topic, '')) > 0;
