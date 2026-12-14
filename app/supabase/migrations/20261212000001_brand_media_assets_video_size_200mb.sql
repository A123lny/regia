-- Blocco AG: i video Veo 3.1 1080p 8s con audio pesano regolarmente
-- tra i 30 e i 150 MB. Il vincolo precedente (20 MB, ereditato dalla
-- Libreria "solo immagini" di F1) rifiuta l'insert e il video pagato
-- viene perso.
-- Alziamo il limite a 200 MB: Veo 1080p 8s sta sotto, Kling 2 master
-- 5s/10s pure. Il controllo applicativo in downloadAndSaveVideo
-- continua a rifiutare >100 MB con messaggio piu' chiaro all'utente,
-- quindi il DB resta un backstop.
-- Idempotente: drop/add constraint.

alter table public.brand_media_assets
  drop constraint if exists media_size_check;

alter table public.brand_media_assets
  add constraint media_size_check check (size_bytes between 1 and 209715200);
