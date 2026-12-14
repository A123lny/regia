-- Blocco AG round 2: media_size_check a 500MB (prima 20MB → 200MB).
-- I video Veo 3.1 1080p 8s con audio pesano regolarmente 30-150MB; un
-- margine fino a 500MB evita ogni rifiuto DB anche su upscale o varianti
-- future. Il controllo applicativo in downloadAndSaveVideo resta come
-- backstop morbido con messaggio chiaro all'utente.
-- Idempotente: drop/add constraint.

alter table public.brand_media_assets
  drop constraint if exists media_size_check;

alter table public.brand_media_assets
  add constraint media_size_check check (size_bytes > 0 and size_bytes <= 524288000);
