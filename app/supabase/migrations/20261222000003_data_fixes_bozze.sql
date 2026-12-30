-- Blocco AS fix dati: marca c00d28eb MANUAL_REMOVED (come 004384ee +
-- 9c781c2a nel migration precedente) + corregge published_at della bozza
-- 2431394d con il created_time reale del post FB (21/12/2026 10:36 UTC
-- fornito da Andrea, a seguito del bug pre-AQ che salvava l'ora del
-- "collega manualmente" invece del created_time reale).
-- Idempotente.

-- c00d28eb: terza bozza dell'incidente 22/12 12:01, anche lei cancellata
-- manualmente da FB. Portata allo stesso stato delle altre due.
update public.content_drafts
set
  published_platform_post_id = null,
  published_permalink_url = null,
  publish_error_message =
    'Post cancellato manualmente da Facebook il 2026-12-22 dopo pubblicazione cron accidentale.',
  publish_error_code = 'MANUAL_REMOVED',
  is_seed = true
where id = 'c00d28eb-5b53-4e7d-8778-a98359dec421';

-- 2431394d: la data di pubblicazione reale e' 21/12/2026 10:36 UTC
-- (created_time dal post FB). Era stata salvata come 22/12 07:12 al
-- momento del "Collega manualmente" (bug fissato in AQ-a: ora si usa
-- il created_time reale, ma la riga esistente va corretta a mano).
update public.content_drafts
set published_at = '2026-12-21T10:36:00Z'
where id = '2431394d-0125-4da2-843e-387b73ca4e74';
