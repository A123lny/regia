-- One-shot: rimuove ** markdown da brand_kits e brand_sensitive_topics
-- (seeded con grassetto nel capitolato, visibili come ** letterali in UI).

update brand_kits
   set tone_of_voice = regexp_replace(tone_of_voice, '\*\*([^\n*]+)\*\*', '\1', 'g'),
       strategic_purpose = regexp_replace(strategic_purpose, '\*\*([^\n*]+)\*\*', '\1', 'g'),
       strategic_year_goal = regexp_replace(strategic_year_goal, '\*\*([^\n*]+)\*\*', '\1', 'g'),
       strategic_direction = regexp_replace(strategic_direction, '\*\*([^\n*]+)\*\*', '\1', 'g')
 where tone_of_voice like '%**%' or strategic_purpose like '%**%'
    or strategic_year_goal like '%**%' or strategic_direction like '%**%';

update brand_sensitive_topics
   set note = regexp_replace(note, '\*\*([^\n*]+)\*\*', '\1', 'g'),
       topic = regexp_replace(topic, '\*\*([^\n*]+)\*\*', '\1', 'g')
 where note like '%**%' or topic like '%**%';
