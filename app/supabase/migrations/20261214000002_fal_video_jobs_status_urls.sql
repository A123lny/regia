-- Blocco AG round 2: persistiamo status_url e response_url restituiti da
-- fal.queue.submit. Senza queste URL il polling e' obbligato a derivare
-- l'app id dal model_id, cosa che e' fragile per modelli con/senza
-- sotto-percorso (es. Veo 3.1 text-to-video usa l'endpoint base
-- "fal-ai/veo3.1" mentre image-to-video usa "fal-ai/veo3.1/image-to-video").
-- Usare status_url/response_url rende il polling resiliente al modello.
-- Idempotente: add column if not exists.

alter table public.fal_video_jobs
  add column if not exists status_url text;

alter table public.fal_video_jobs
  add column if not exists response_url text;

comment on column public.fal_video_jobs.status_url is
  'URL completa restituita da fal.queue.submit per leggere lo stato (preferita rispetto al derivare l app id dal model_id).';
comment on column public.fal_video_jobs.response_url is
  'URL completa restituita da fal.queue.submit per leggere il risultato finale.';
