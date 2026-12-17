// Configurazione fal.ai (modelli, size per canale, costi stimati).
// Il file è importabile sia server che client (non esporta la chiave).
// La chiave FAL_KEY sta solo nelle env server; mai nel bundle browser.

export type FalImageModelId =
  | "fal-ai/flux/schnell"
  | "fal-ai/flux-pro/v1.1"
  | "fal-ai/flux-lora"
  // ─── Blocco AH (FASE 2): finiture premium per "Usa questa" ────────────
  // ID endpoint allineati alle pagine fal.ai/models/<id> (round 2026-12-16).
  // Imagen 4 Ultra (Google): foto realistiche. Parametro: aspect_ratio.
  | "fal-ai/imagen4/preview/ultra"
  // Nano Banana 2 (Google, text-to-image + text editing). Parametro: aspect_ratio.
  | "fal-ai/nano-banana-2"
  // FLUX.2 [pro]. Parametro: image_size (preset string o oggetto {w,h}).
  | "fal-ai/flux-2-pro";

// Modello veloce per le 2–4 anteprime (Apache 2.0, ~2s, basso costo).
export const FAL_PREVIEW_MODEL: FalImageModelId = "fal-ai/flux/schnell";
// Modello di qualità per la variante finale scelta dall'utente.
export const FAL_QUALITY_MODEL: FalImageModelId = "fal-ai/flux-pro/v1.1";
// Modello che accetta loras[]: usato quando brand_kit.lora_model_url è
// valorizzato, in modo che le generazioni applichino lo stile addestrato
// (vedi lora-training-actions.ts). Pricing simile a flux/dev.
export const FAL_LORA_MODEL: FalImageModelId = "fal-ai/flux-lora";

// ─── Blocco AH FASE 2: finiture premium selezionabili ─────────────────
// 3 opzioni di "Usa questa" (modello finale, non per anteprime):
//  - photo: Imagen 4 Ultra (DEFAULT, foto realistiche)
//  - graphic: Nano Banana 2 (grafiche con testo leggibile)
//  - standard: FLUX.2 [pro] (bilanciato)
export type FalFinishKey = "photo" | "graphic" | "standard";
export const FAL_FINISH_MODEL_BY_KEY: Record<FalFinishKey, FalImageModelId> = {
  photo: "fal-ai/imagen4/preview/ultra",
  graphic: "fal-ai/nano-banana-2",
  standard: "fal-ai/flux-2-pro",
};
export const FAL_FINISH_LABEL_BY_KEY: Record<FalFinishKey, string> = {
  photo: "Foto realistica (Imagen 4 Ultra)",
  graphic: "Grafica con testo (Nano Banana 2)",
  standard: "Standard (FLUX.2 [pro])",
};
// Costi per immagine stimati al listino fal.ai 2026-12. Se cambia, qui
// (non nel codice).
export const FAL_FINISH_COST_BY_KEY: Record<FalFinishKey, number> = {
  photo: 0.06,
  graphic: 0.04,
  standard: 0.05,
};
// Default temporaneamente spostato da "photo" (Imagen 4 Ultra) a "standard"
// (FLUX.2 pro) perche' l'endpoint fal "imagen4/preview/ultra" risponde
// "Application 'imagen4' not found" in produzione. Finche' non verifichiamo
// la pagina fal del modello (potrebbe essere cambiato ID: imagen-4-ultra,
// imagen4/ultra, ecc.), il default stabile è FLUX.2 pro.
export const FAL_FINISH_DEFAULT: FalFinishKey = "standard";

// Numero di anteprime generate al click "Genera anteprime".
export const FAL_PREVIEW_COUNT = 4;

// Costo stimato per immagine, aggiornato ai prezzi listati fal.ai (nov 2026).
export const FAL_COST_USD: Record<FalImageModelId, number> = {
  "fal-ai/flux/schnell": 0.003,
  "fal-ai/flux-pro/v1.1": 0.04,
  "fal-ai/flux-lora": 0.025,
  "fal-ai/imagen4/preview/ultra": FAL_FINISH_COST_BY_KEY.photo,
  "fal-ai/nano-banana-2": FAL_FINISH_COST_BY_KEY.graphic,
  "fal-ai/flux-2-pro": FAL_FINISH_COST_BY_KEY.standard,
};

// Parametro dimensione: modelli diversi accettano schemi diversi.
// Imagen 4 Ultra / Nano Banana 2 (Google): aspect_ratio stringa (1:1, 9:16, ...)
// FLUX schnell/pro/lora/2-pro: image_size oggetto {width, height} (o preset)
export function buildFalSizeParam(
  modelId: FalImageModelId,
  size: { width: number; height: number },
): Record<string, unknown> {
  const isGoogleAspectRatio =
    modelId === "fal-ai/imagen4/preview/ultra" || modelId === "fal-ai/nano-banana-2";
  if (!isGoogleAspectRatio) {
    return { image_size: { width: size.width, height: size.height } };
  }
  // Mappa width/height all'aspect_ratio supportato piu' vicino.
  const r = size.width / size.height;
  // Tolleranza per avvicinare 768x1344 (0.571) a 9:16 (0.5625).
  if (Math.abs(r - 1) < 0.08) return { aspect_ratio: "1:1" };
  if (Math.abs(r - 9 / 16) < 0.08) return { aspect_ratio: "9:16" };
  if (Math.abs(r - 16 / 9) < 0.08) return { aspect_ratio: "16:9" };
  if (Math.abs(r - 3 / 4) < 0.08) return { aspect_ratio: "3:4" };
  if (Math.abs(r - 4 / 3) < 0.08) return { aspect_ratio: "4:3" };
  // Facebook link 1200x628 (1.91:1) ricade su 16:9 come best effort.
  if (r > 1.6) return { aspect_ratio: "16:9" };
  if (r < 0.65) return { aspect_ratio: "9:16" };
  return { aspect_ratio: "1:1" };
}

// ─── Video (image-to-video + text-to-video) ─────────────────────────────
// Modelli esposti all'Owner:
//  - Veo 3.1 con audio: DEFAULT consigliato (Google Veo via fal.ai, audio
//    nativo). Prima scelta per qualita' + audio ambiente.
//  - Kling 3 Pro: seconda scelta (no audio, ottima qualita' video).
//  - Kling 2.5 Turbo Pro: economico medio.
//  - Kling v2 master "Economico": test, costo minimo.
export type FalVideoModelId =
  | "fal-ai/veo3.1/image-to-video"
  | "fal-ai/veo3.1"
  | "fal-ai/kling-video/v2/master/image-to-video"
  | "fal-ai/kling-video/v2.5-turbo/pro/image-to-video"
  | "fal-ai/kling-video/v3/pro/image-to-video"
  | "fal-ai/kling-video/v3/pro/text-to-video";

// Default retrocompat per codice legacy.
export const FAL_VIDEO_MODEL: FalVideoModelId = "fal-ai/kling-video/v2/master/image-to-video";
export const FAL_VIDEO_COST_USD = 0.1;

// Costo per secondo per ciascun modello (listino fal.ai al 2026-12).
// Veo 3.1 con audio: ~$0.40/s (8s = $3.20). Kling 3 Pro ~$0.22/s.
export const FAL_VIDEO_COST_PER_SECOND_USD: Record<FalVideoModelId, number> = {
  "fal-ai/veo3.1/image-to-video": 0.4,
  "fal-ai/veo3.1": 0.4,
  "fal-ai/kling-video/v2/master/image-to-video": 0.02,
  "fal-ai/kling-video/v2.5-turbo/pro/image-to-video": 0.07,
  "fal-ai/kling-video/v3/pro/image-to-video": 0.22,
  "fal-ai/kling-video/v3/pro/text-to-video": 0.22,
};

// Modelli che PRODUCONO AUDIO nativamente. L'UI mostra "con audio" e il
// video player della bozza NON applica muted di default per questi.
export const FAL_VIDEO_MODELS_WITH_AUDIO: ReadonlySet<FalVideoModelId> = new Set<FalVideoModelId>([
  "fal-ai/veo3.1/image-to-video",
  "fal-ai/veo3.1",
]);

// Modelli che richiedono / supportano duration fissa (Veo: 8s).
// Kling: 5 o 10. Veo: solo 8.
export const FAL_VIDEO_FIXED_DURATION: Partial<Record<FalVideoModelId, number>> = {
  "fal-ai/veo3.1/image-to-video": 8,
  "fal-ai/veo3.1": 8,
};

// Mapping dai nomi UI ai model id fal effettivi.
// Default UI veo-3.1 (vedi fal-video-panel.tsx stato iniziale).
export const FAL_VIDEO_MODEL_BY_KEY: Record<string, FalVideoModelId> = {
  "veo-3.1": "fal-ai/veo3.1/image-to-video",
  "veo-3.1-text": "fal-ai/veo3.1",
  default: "fal-ai/kling-video/v2/master/image-to-video",
  "kling-2.5-turbo-pro": "fal-ai/kling-video/v2.5-turbo/pro/image-to-video",
  "kling-3-pro": "fal-ai/kling-video/v3/pro/image-to-video",
  "kling-3-pro-text": "fal-ai/kling-video/v3/pro/text-to-video",
};
// Timeout polling long-running: video sincrono può superare la finestra
// Vercel (300s max). Qui usiamo queue.submit + status polling.
export const FAL_VIDEO_DEFAULT_DURATION_S = 5;
export const FAL_VIDEO_DEFAULT_ASPECT = "9:16" as const;

// Formato in base al canale della bozza. Dimensioni allineate agli standard IG/FB.
export type FalImageSize = {
  width: number;
  height: number;
  label: string;
};

export type DraftChannelHint = "instagram_post" | "instagram_story" | "facebook_link" | "generic";

// Size per PREVIEW (bassa risoluzione = veloce, economico).
export const FAL_SIZE_BY_CHANNEL: Record<DraftChannelHint, FalImageSize> = {
  instagram_post: { width: 1024, height: 1024, label: "Instagram post (1:1)" },
  instagram_story: { width: 768, height: 1344, label: "Story / Reel (9:16)" },
  facebook_link: { width: 1200, height: 628, label: "Facebook link (1.91:1)" },
  generic: { width: 1024, height: 1024, label: "Social generico (1:1)" },
};

// Size per FINALE (alta risoluzione, usata su "Usa questa alta qualita").
// 9:16 -> 1080x1920 (standard IG Story/Reels).
export const FAL_SIZE_FINAL_BY_CHANNEL: Record<DraftChannelHint, FalImageSize> = {
  instagram_post: { width: 1440, height: 1440, label: "Instagram post (1:1) alta" },
  instagram_story: { width: 1080, height: 1920, label: "Story / Reel (9:16) alta" },
  facebook_link: { width: 1200, height: 628, label: "Facebook link (1.91:1)" },
  generic: { width: 1440, height: 1440, label: "Social generico (1:1) alta" },
};

// Slug del provider media richiesto in media_providers per abilitare fal.
// Allineato al punto 3 della spec: senza record attivo con questo slug,
// la generazione esterna è disabilitata (resta solo "Da template").
export const FAL_PROVIDER_SLUG = "fal-ai";
