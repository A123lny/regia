// Default Creatomate sources (RenderScript JSON) usabili SENZA template
// pre-registrato nel pannello Creatomate. Permettono "Crea visual" di
// funzionare subito dopo l'attivazione dell'account.
//
// Ogni default è un oggetto source compatibile con l'API POST /v2/renders:
//   { output_format, width, height, duration?, elements: [...] }
//
// Doc: https://creatomate.com/docs/json/introduction

export type DefaultVariant =
  | "square_post"
  | "story_reel"
  | "poster_a4"
  | "reel_15s_multi"
  | "spot_15s_premium";

export const DEFAULT_VARIANT_LABELS: Record<DefaultVariant, string> = {
  square_post: "Post quadrato 1080×1080",
  story_reel: "Story / Reel 1080×1920 (video 8s)",
  poster_a4: "Locandina A4",
  reel_15s_multi: "Reel 15s multi-clip (2-4 media + musica)",
  spot_15s_premium:
    "Spot 15s premium (hook + offerta + dettaglio + closing con logo e contatti)",
};

// Tracce musicali royalty-free preimpostate (volume basso 10%).
//
// NB Blocco AB: Mixkit.co ora blocca il download da scraper (403). Per rendere
// il Reel multi-clip affidabile, le tracce vanno ospitate sul nostro bucket
// Supabase pubblico "public-assets" (o equivalente). Finche' non sono
// caricate, la musica viene "degradata gentilmente": render parte senza
// musica invece di fallire (vedi reelMultiClipSource: musicUrl opzionale).
//
// TODO Owner: caricare 3 mp3 royalty-free (es. pixabay.com/music/) nel bucket
// content-media/public/music/ e aggiornare REEL_MUSIC_PRESETS con le URL
// firmate a lunga scadenza.
export const REEL_MUSIC_PRESETS = [
  { id: "none", label: "Nessuna (consigliato per ora)", url: null as string | null },
  {
    id: "upbeat",
    label: "Upbeat (ritmo allegro) — richiede upload bucket",
    // Placeholder: URL sostituita da variabile env NEXT_PUBLIC_REEL_MUSIC_UPBEAT
    // se configurata. Il server fa fallback a null se host non raggiungibile.
    url: process.env["NEXT_PUBLIC_REEL_MUSIC_UPBEAT"] || null,
  },
  {
    id: "cinematic",
    label: "Cinematica (atmosfera) — richiede upload bucket",
    url: process.env["NEXT_PUBLIC_REEL_MUSIC_CINEMATIC"] || null,
  },
  {
    id: "corporate",
    label: "Corporate (energico) — richiede upload bucket",
    url: process.env["NEXT_PUBLIC_REEL_MUSIC_CORPORATE"] || null,
  },
];

export type DefaultBrandContext = {
  displayName: string;
  color: string; // hex
  logoUrl: string | null;
  // FASE 3 Spot 15s: contatti opzionali per lo scene di closing.
  address?: string | null;
  phone?: string | null;
  // Font brand opzionale (default Bricolage) per il titolo animato.
  fontFamily?: string | null;
};

export type DefaultDraftContext = {
  shortTitle: string; // es. prima frase bozza
  body: string; // testo completo bozza
  ctaText?: string; // es. "Prenota ora"
  /** URL dell'immagine gia' allegata alla bozza. Se presente, viene usata
   * come sfondo (con overlay per leggibilita' del testo) invece del colore
   * solido del brand. */
  backgroundImageUrl?: string;
  /** Se true: il backgroundImageUrl è in realta' un VIDEO (mp4). Il
   * renderer usa type="video" con trim invece di image + Ken Burns. */
  backgroundIsVideo?: boolean;
};

// IMPORTANTE: in Creatomate
//  - `track` deve essere un intero >=1 (<=1000). Elementi sullo stesso
//    track si sostituiscono a vicenda nel tempo: servono track DIVERSI
//    per una composizione statica (1=sfondo, 2=pannelli/immagini, 3+=testo/logo).
//  - l'anchor di default è "50%" (centro). Se metti x=0 con anchor 50%,
//    il CENTRO dell'elemento sta a 0 del canvas -> l'elemento esce per 3/4.
//    Gestisco tutti gli elementi con anchor "0%" (top-left) + le
//    coordinate x/y/w/h sono percentuali del canvas rispetto allo spigolo
//    in alto a sinistra. Convenzione: il modello mentale è uguale al CSS.

function textEl(opts: {
  name: string;
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
  fontSize: number;
  fontWeight?: 400 | 700 | 800;
  color?: string;
  horizontalAlign?: "left" | "center" | "right";
  track?: number;
}) {
  return {
    name: opts.name,
    type: "text",
    track: opts.track ?? 3,
    // Anchor top-left: x/y sono lo spigolo in alto a sinistra del box testo.
    x_anchor: "0%",
    y_anchor: "0%",
    x: `${opts.x}%`,
    y: `${opts.y}%`,
    width: `${opts.width}%`,
    height: `${opts.height}%`,
    fill_color: opts.color ?? "#ffffff",
    font_family: "Inter",
    font_weight: String(opts.fontWeight ?? 700),
    // Font size adattivo: Creatomate fitta il testo dentro width/height
    // partendo da font_size come massimo. Serve dare un'altezza sufficiente
    // + text_wrap true, e la lib riduce automaticamente se l'overflow sarebbe.
    font_size: `${opts.fontSize}px`,
    font_size_minimum: "14px",
    font_size_maximum: `${opts.fontSize}px`,
    line_height: "120%",
    text_wrap: true,
    text_clip: true,
    horizontal_alignment: opts.horizontalAlign ?? "left",
    vertical_alignment: "50%",
    text: opts.text,
  };
}

function rectEl(opts: {
  name: string;
  color: string;
  x: number;
  y: number;
  w: number;
  h: number;
  track?: number;
}) {
  return {
    name: opts.name,
    type: "shape",
    track: opts.track ?? 2,
    x_anchor: "0%",
    y_anchor: "0%",
    x: `${opts.x}%`,
    y: `${opts.y}%`,
    width: `${opts.w}%`,
    height: `${opts.h}%`,
    fill_color: opts.color,
    // Path quadrato 100×100 (viewport del path = width/height dell'elemento).
    path: "M 0 0 L 100 0 L 100 100 L 0 100 Z",
  };
}

function imageEl(opts: {
  name: string;
  url: string;
  x: number;
  y: number;
  w: number;
  h: number;
  fit?: "contain" | "cover";
  track?: number;
}) {
  return {
    name: opts.name,
    type: "image",
    track: opts.track ?? 2,
    x_anchor: "0%",
    y_anchor: "0%",
    x: `${opts.x}%`,
    y: `${opts.y}%`,
    width: `${opts.w}%`,
    height: `${opts.h}%`,
    fit: opts.fit ?? "cover",
    source: opts.url,
  };
}

// ────────────────────────────────────────────────────────────────────────
// Default 1 — Post quadrato 1080×1080 (immagine)
// Fondo brand color, titolo grande su banda bianca, logo in alto a destra.
// ────────────────────────────────────────────────────────────────────────

export function squarePostSource(
  brand: DefaultBrandContext,
  draft: DefaultDraftContext,
): Record<string, unknown> {
  const hasBg = !!draft.backgroundImageUrl;
  const elements: Array<Record<string, unknown>> = [];
  // Sfondo: immagine della bozza (cover full-canvas) O colore del brand.
  if (hasBg) {
    elements.push(
      imageEl({
        name: "bg_image",
        url: draft.backgroundImageUrl ?? "",
        x: 0,
        y: 0,
        w: 100,
        h: 100,
        fit: "cover",
        track: 1,
      }),
    );
    // Overlay scuro per leggibilita' del titolo sopra foto.
    elements.push({
      ...rectEl({ name: "overlay", color: "#000000", x: 0, y: 0, w: 100, h: 100, track: 2 }),
      fill_color: "rgba(0,0,0,0.35)",
    });
  } else {
    elements.push(rectEl({ name: "bg", color: brand.color, x: 0, y: 0, w: 100, h: 100, track: 1 }));
  }
  // Pannello bianco centrale (solo se non c'e' foto di sfondo).
  if (!hasBg) {
    elements.push(rectEl({ name: "panel", color: "#ffffff", x: 7, y: 20, w: 86, h: 60, track: 2 }));
  }
  elements.push(
    textEl({
      name: "title",
      text: draft.shortTitle || brand.displayName,
      x: 8,
      y: hasBg ? 60 : 25,
      width: 84,
      height: 25,
      fontSize: hasBg ? 92 : 72,
      fontWeight: 800,
      color: hasBg ? "#ffffff" : brand.color,
      horizontalAlign: hasBg ? "center" : "left",
      track: 3,
    }),
    textEl({
      name: "body",
      text: draft.body || "",
      x: 8,
      y: hasBg ? 83 : 55,
      width: 84,
      height: 10,
      fontSize: hasBg ? 32 : 32,
      fontWeight: 400,
      color: hasBg ? "#ffffff" : "#333333",
      horizontalAlign: hasBg ? "center" : "left",
      track: 4,
    }),
  );
  if (!hasBg) {
    elements.push(
      textEl({
        name: "brandname",
        text: brand.displayName,
        x: 7,
        y: 88,
        width: 86,
        height: 6,
        fontSize: 28,
        fontWeight: 700,
        color: "#ffffff",
        horizontalAlign: "left",
        track: 5,
      }),
    );
  }
  if (brand.logoUrl) {
    elements.push(
      imageEl({
        name: "logo",
        url: brand.logoUrl,
        x: 76,
        y: 4,
        w: 20,
        h: 10,
        fit: "contain",
        track: 6,
      }),
    );
  }
  return {
    output_format: "jpg",
    width: 1080,
    height: 1080,
    elements,
  };
}

// ────────────────────────────────────────────────────────────────────────
// Default 2 — Story/Reel 1080×1920 video 8s
// Fondo sfumato, titolo zoom-in, call-to-action in basso.
// ────────────────────────────────────────────────────────────────────────

export function storyReelSource(
  brand: DefaultBrandContext,
  draft: DefaultDraftContext,
): Record<string, unknown> {
  // IMPORTANTE: in Creatomate ogni elemento che vuoi vedere simultaneamente
  // DEVE stare su un track diverso. Elementi sullo stesso track si
  // sostituiscono temporalmente. Nel giro precedente avevamo cta_bg e
  // text_backdrop entrambi su track 2: cta_bg spariva.
  // Mappa track:
  //   1  background (color o immagine)
  //   2  overlay full-canvas scuro (solo se bg_image)
  //   3  text_backdrop dietro titolo/body
  //   4  title
  //   5  body
  //   6  cta_bg (riquadro CTA)
  //   7  cta text
  //   8  logo
  const hasBg = !!draft.backgroundImageUrl;
  const bgIsVideo = hasBg && !!draft.backgroundIsVideo;
  const STORY_DURATION = 8;
  const elements: Array<Record<string, unknown>> = [];
  if (hasBg && bgIsVideo) {
    // Allegato VIDEO: usalo come sfondo pieno, muto, trim 8s per matchare
    // la durata del Reel. Blocco AD fix: prima usavamo sempre imageEl
    // che falliva se l'URL era un mp4.
    elements.push({
      name: "bg_video",
      type: "video",
      track: 1,
      time: 0,
      duration: STORY_DURATION,
      x_anchor: "0%",
      y_anchor: "0%",
      x: "0%",
      y: "0%",
      width: "100%",
      height: "100%",
      fit: "cover",
      source: draft.backgroundImageUrl ?? "",
      // Audio video preservato (Veo ambient sound). Volume 0.7.
      volume: 0.7,
      // Loop: se il video sorgente è piu' corto di STORY_DURATION,
      // Creatomate ripete il clip per riempire la timeline. Evita i
      // 3s "neri" segnalati dall'utente (video Veo 5s + Story 8s).
      // Se piu' lungo, la "duration" tronca a 8s automaticamente.
      loop: true,
    });
    elements.push({
      ...rectEl({ name: "overlay", color: "#000000", x: 0, y: 0, w: 100, h: 100, track: 2 }),
      fill_color: "rgba(0,0,0,0.4)",
    });
  } else if (hasBg) {
    elements.push(
      imageEl({
        name: "bg_image",
        url: draft.backgroundImageUrl ?? "",
        x: 0,
        y: 0,
        w: 100,
        h: 100,
        fit: "cover",
        track: 1,
      }),
    );
    elements.push({
      ...rectEl({ name: "overlay", color: "#000000", x: 0, y: 0, w: 100, h: 100, track: 2 }),
      fill_color: "rgba(0,0,0,0.4)",
    });
  } else {
    elements.push(rectEl({ name: "bg", color: brand.color, x: 0, y: 0, w: 100, h: 100, track: 1 }));
  }
  // Pannello scuro semi-trasparente dietro titolo+body.
  elements.push({
    ...rectEl({ name: "text_backdrop", color: "#000000", x: 0, y: 26, w: 100, h: 54, track: 3 }),
    fill_color: "rgba(0,0,0,0.5)",
  });
  elements.push({
    ...textEl({
      name: "title",
      text: draft.shortTitle || brand.displayName,
      x: 6,
      y: 32,
      width: 88,
      height: 25,
      fontSize: 96,
      fontWeight: 800,
      color: "#ffffff",
      horizontalAlign: "center",
      track: 4,
    }),
    animations: [{ type: "scale", scope: "element", duration: 1.5, easing: "cubic-out" }],
  });
  elements.push(
    textEl({
      name: "body",
      text: draft.body || "",
      x: 8,
      y: 62,
      width: 84,
      height: 15,
      fontSize: 42,
      fontWeight: 400,
      color: "#ffffff",
      horizontalAlign: "center",
      track: 5,
    }),
  );
  // CTA button pieno colore brand, track dedicato (6).
  elements.push(
    rectEl({ name: "cta_bg", color: brand.color, x: 16, y: 81, w: 68, h: 10, track: 6 }),
  );
  // CTA text: stesso bounding box del button (x/y/w/h identici), anchor
  // top-left come il resto del file. Centro via x_alignment + y_alignment
  // "50%" (sintassi Creatomate per text content, non horizontal_alignment).
  // Track 7 sopra cta_bg.
  elements.push({
    name: "cta",
    type: "text",
    track: 7,
    x_anchor: "0%",
    y_anchor: "0%",
    x: "16%",
    y: "81%",
    width: "68%",
    height: "10%",
    fill_color: "#ffffff",
    font_family: "Inter",
    font_weight: "700",
    font_size: "38px",
    font_size_minimum: "14px",
    font_size_maximum: "38px",
    line_height: "100%",
    text_wrap: true,
    text_clip: true,
    // Entrambi i set di property name (Creatomate ha rinominato tra v1/v2:
    // horizontal_alignment / x_alignment). Mettiamoli entrambi per sicurezza.
    horizontal_alignment: "center",
    vertical_alignment: "center",
    x_alignment: "50%",
    y_alignment: "50%",
    text: draft.ctaText || "Scopri di più",
  });
  if (brand.logoUrl) {
    elements.push(
      imageEl({
        name: "logo",
        url: brand.logoUrl,
        x: 40,
        y: 5,
        w: 20,
        h: 8,
        fit: "contain",
        track: 8,
      }),
    );
  }
  return {
    output_format: "mp4",
    width: 1080,
    height: 1920,
    duration: 8,
    frame_rate: 25,
    elements,
  };
}

// ────────────────────────────────────────────────────────────────────────
// Default 3 — Locandina A4 2480×3508 @ 300dpi
// Titolo grande, blocco testo centrale, brand name in basso.
// ────────────────────────────────────────────────────────────────────────

export function posterA4Source(
  brand: DefaultBrandContext,
  draft: DefaultDraftContext,
): Record<string, unknown> {
  // Fix Blocco V: la banda inferiore apparevano neri perche' bg_image e
  // bg_bot erano sullo stesso track 1 (conflitto temporale). Ogni elemento
  // ora su track dedicato. Testo sempre scuro su sfondo chiaro per
  // contrasto >= 4.5:1 (title brand-color, body #1a1a1a nero quasi-full,
  // cta brand-color).
  //
  // Mappa track:
  //   1  bg_image (foto, solo meta' superiore) oppure bg pieno cream
  //   2  bg_bot (cream, meta' inferiore sotto la foto)
  //   3  top_band colore brand (solo se !hasBg)
  //   4  brandname (solo se !hasBg)
  //   5  title
  //   6  body
  //   7  cta
  const hasBg = !!draft.backgroundImageUrl;
  const elements: Array<Record<string, unknown>> = [];
  if (hasBg) {
    elements.push(
      imageEl({
        name: "bg_image",
        url: draft.backgroundImageUrl ?? "",
        x: 0,
        y: 0,
        w: 100,
        h: 50,
        fit: "cover",
        track: 1,
      }),
    );
    elements.push(
      rectEl({ name: "bg_bot", color: "#f8f5f0", x: 0, y: 50, w: 100, h: 50, track: 2 }),
    );
  } else {
    elements.push(rectEl({ name: "bg", color: "#f8f5f0", x: 0, y: 0, w: 100, h: 100, track: 1 }));
    elements.push(
      rectEl({ name: "top_band", color: brand.color, x: 0, y: 0, w: 100, h: 18, track: 3 }),
    );
    elements.push(
      textEl({
        name: "brandname",
        text: brand.displayName,
        x: 8,
        y: 4,
        width: 84,
        height: 10,
        fontSize: 140,
        fontWeight: 800,
        color: "#ffffff",
        horizontalAlign: "center",
        track: 4,
      }),
    );
  }
  elements.push(
    textEl({
      name: "title",
      text: draft.shortTitle || "Novità",
      x: 8,
      y: hasBg ? 55 : 28,
      width: 84,
      height: 15,
      fontSize: 180,
      fontWeight: 800,
      color: brand.color,
      horizontalAlign: "center",
      track: 5,
    }),
    textEl({
      name: "body",
      text: draft.body || "",
      x: 8,
      y: hasBg ? 72 : 48,
      width: 84,
      height: 20,
      fontSize: 70,
      fontWeight: 400,
      color: "#1a1a1a",
      horizontalAlign: "center",
      track: 6,
    }),
    textEl({
      name: "cta",
      text: draft.ctaText || brand.displayName,
      x: 8,
      y: 92,
      width: 84,
      height: 5,
      fontSize: 90,
      fontWeight: 700,
      color: brand.color,
      horizontalAlign: "center",
      track: 7,
    }),
  );
  return {
    output_format: "jpg",
    width: 2480,
    height: 3508,
    elements,
  };
}

// ────────────────────────────────────────────────────────────────────────
// Default 4 — Reel 15s multi-clip 1080x1920
// 3 clip da 5s ciascuna con Ken Burns su foto, transizioni fade, musica low
// volume, logo brand finale. Blocco AA.
//
// Input aggiuntivo: mediaClips (2-4 asset Libreria), musicUrl, enableSubtitles.
// ────────────────────────────────────────────────────────────────────────

export type ReelClipSource = {
  url: string; // signedUrl del media asset
  type: "image" | "video"; // determina Ken Burns (image) o trim (video)
};

export type ReelMultiClipDraftContext = DefaultDraftContext & {
  clips: ReelClipSource[]; // 2-4
  musicUrl?: string | null;
  enableSubtitles?: boolean;
  priceOrOffer?: string; // es. "50 €" per la clip 2
};

export function reelMultiClipSource(
  brand: DefaultBrandContext,
  draft: ReelMultiClipDraftContext,
): Record<string, unknown> {
  const clips = draft.clips.slice(0, 4);
  if (clips.length < 2) {
    throw new Error("Reel multi-clip richiede almeno 2 media.");
  }
  // Totale FISSO 15s (Reel 15s multi-clip). Dura ogni clip uguale: 7.5s con
  // 2 clip, 5s con 3, 3.75s con 4. L'ultima clip ha CTA+logo overlay.
  const totalDuration = 15;
  const CLIP_DURATION = totalDuration / clips.length;
  const elements: Array<Record<string, unknown>> = [];

  // Audio clip video: PRESERVIAMO l'audio ambiente (Veo 3.1 lo include).
  // Se c'e' musica, abbassiamo il volume clip a 0.2 per lasciare respiro
  // alla traccia. Senza musica, volume 0.7 (clip chiaro, non troppo forte).
  const hasMusic = Boolean(draft.musicUrl);
  const clipVideoVolume = hasMusic ? 0.2 : 0.7;

  // Track 1: sequenza dei clip (ogni clip ha time + duration espliciti).
  // Round 3 fix: anchor al CENTRO (50%,50%) invece che top-left. Creatomate
  // interpreta piu' affidabilmente "fill del frame" + Ken Burns scale-center
  // con questa configurazione. Prima alcuni render mostravano foto piccole
  // centrate invece che full-screen.
  clips.forEach((clip, i) => {
    const startAt = i * CLIP_DURATION;
    if (clip.type === "video") {
      elements.push({
        name: `clip_${i + 1}`,
        type: "video",
        track: 1,
        time: startAt,
        duration: CLIP_DURATION,
        x_anchor: "50%",
        y_anchor: "50%",
        x: "50%",
        y: "50%",
        width: "100%",
        height: "100%",
        fit: "cover",
        source: clip.url,
        volume: clipVideoVolume,
        trim_start: 0,
        trim_duration: CLIP_DURATION,
      });
    } else {
      // Foto con Ken Burns centrato: scale 1.0 -> 1.15 attorno al centro.
      elements.push({
        name: `clip_${i + 1}`,
        type: "image",
        track: 1,
        time: startAt,
        duration: CLIP_DURATION,
        x_anchor: "50%",
        y_anchor: "50%",
        x: "50%",
        y: "50%",
        width: "100%",
        height: "100%",
        fit: "cover",
        source: clip.url,
        animations: [
          {
            time: 0,
            duration: CLIP_DURATION,
            easing: "linear",
            type: "scale",
            x_scale: 1.0,
            y_scale: 1.0,
            x_scale_end: 1.15,
            y_scale_end: 1.15,
          },
        ],
      });
    }
  });

  // Dark gradient dietro al testo per leggibilita'.
  elements.push({
    name: "text_backdrop",
    type: "shape",
    track: 3,
    x_anchor: "0%",
    y_anchor: "0%",
    x: "0%",
    y: "60%",
    width: "100%",
    height: "40%",
    fill_color: "rgba(0,0,0,0.55)",
    path: "M 0 0 L 100 0 L 100 100 L 0 100 Z",
  });

  // Clip 1 (0-5s): titolo grande animato.
  elements.push({
    name: "title",
    type: "text",
    track: 4,
    time: 0,
    duration: CLIP_DURATION,
    x_anchor: "50%",
    y_anchor: "50%",
    x: "50%",
    y: "72%",
    width: "88%",
    height: "20%",
    fill_color: "#ffffff",
    font_family: "Inter",
    font_weight: "800",
    font_size: "100px",
    font_size_minimum: "40px",
    font_size_maximum: "120px",
    line_height: "110%",
    text_wrap: true,
    horizontal_alignment: "center",
    vertical_alignment: "50%",
    text: draft.shortTitle || brand.displayName,
    // Animazione scale-in iniziale sul titolo (chiavi Creatomate corrette).
    animations: [
      {
        time: 0,
        duration: 0.8,
        easing: "cubic-out",
        type: "scale",
        x_scale: 0.8,
        y_scale: 0.8,
        x_scale_end: 1.0,
        y_scale_end: 1.0,
      },
    ],
  });

  // Sottotitolo clip 1: estratto breve dal body della bozza, sotto il titolo.
  // IMPORTANTE: track DIVERSO dal titolo (regola Creatomate: elementi sullo
  // stesso track in tempo sovrapposto si sostituiscono a vicenda). Prima era
  // su track 4 come il titolo e lo rimpiazzava -> "titolo mancante" segnalato.
  if (draft.body && draft.body.trim().length > 0) {
    elements.push({
      name: "title_subtitle",
      type: "text",
      track: 41,
      time: 0,
      duration: CLIP_DURATION,
      x_anchor: "50%",
      y_anchor: "50%",
      x: "50%",
      y: "92%",
      width: "88%",
      height: "6%",
      fill_color: "#ffffff",
      font_family: "Inter",
      font_weight: "500",
      font_size: "36px",
      font_size_minimum: "20px",
      font_size_maximum: "40px",
      line_height: "110%",
      text_wrap: true,
      horizontal_alignment: "center",
      vertical_alignment: "50%",
      text: draft.body.slice(0, 80),
    });
  }

  // Clip 2 (5-10s): prezzo / offerta in evidenza.
  // Round 3 fix: scatola testo PIU' GRANDE (94% x 40%) + font min piu' basso
  // (28px) + line_height 115% per evitare il "troncato a meta' parola".
  // Creatomate con text_wrap: true e questa configurazione riesce a far
  // stare anche prezzi lunghi tipo "€47,99 cambio gomme invernali 4 ruote
  // con smaltimento incluso" in 3-4 righe leggibili.
  if (clips.length >= 2) {
    elements.push({
      name: "price",
      type: "text",
      track: 4,
      time: CLIP_DURATION,
      duration: CLIP_DURATION,
      x_anchor: "50%",
      y_anchor: "50%",
      x: "50%",
      // Zona centrale, piu' ampia verticalmente per contenere 3-4 righe.
      y: "40%",
      width: "94%",
      height: "40%",
      fill_color: "#ffffff",
      font_family: "Bricolage",
      font_weight: "800",
      font_size: "140px",
      font_size_minimum: "28px",
      font_size_maximum: "160px",
      line_height: "115%",
      text_wrap: true,
      horizontal_alignment: "center",
      vertical_alignment: "50%",
      text: draft.priceOrOffer || draft.body.slice(0, 80),
    });
  }

  // Clip finale: CTA + logo + nome brand. L'ultima clip ha SEMPRE questo
  // trattamento (clips.length puo' essere 2/3/4).
  const clip3Start = (clips.length - 1) * CLIP_DURATION;
  elements.push({
    name: "cta_bg",
    type: "shape",
    track: 5,
    time: clip3Start + 0.5,
    duration: CLIP_DURATION - 0.5,
    x_anchor: "0%",
    y_anchor: "0%",
    x: "16%",
    y: "70%",
    width: "68%",
    height: "10%",
    fill_color: brand.color,
    path: "M 0 0 L 100 0 L 100 100 L 0 100 Z",
  });
  elements.push({
    name: "cta",
    type: "text",
    track: 6,
    time: clip3Start + 0.5,
    duration: CLIP_DURATION - 0.5,
    x_anchor: "0%",
    y_anchor: "0%",
    x: "16%",
    y: "70%",
    width: "68%",
    height: "10%",
    fill_color: "#ffffff",
    font_family: "Inter",
    font_weight: "700",
    font_size: "48px",
    line_height: "100%",
    horizontal_alignment: "center",
    vertical_alignment: "50%",
    text: draft.ctaText || "Scopri di più",
  });
  // Outro: logo del brand (se presente) + nome brand centrato grande,
  // NEL COLORE DEL BRAND, sopra la CTA. Durante l'ultima clip.
  if (brand.logoUrl) {
    // Logo grande centrato (contain per non deformarlo).
    elements.push({
      name: "logo_outro",
      type: "image",
      track: 7,
      time: clip3Start,
      duration: CLIP_DURATION,
      x_anchor: "50%",
      y_anchor: "50%",
      x: "50%",
      y: "28%",
      width: "40%",
      height: "18%",
      fit: "contain",
      source: brand.logoUrl,
    });
  }
  // Nome brand centrato grande nel colore brand. Posizione sopra CTA.
  elements.push({
    name: "brand_name_outro",
    type: "text",
    track: 8,
    time: clip3Start,
    duration: CLIP_DURATION,
    x_anchor: "50%",
    y_anchor: "50%",
    x: "50%",
    y: brand.logoUrl ? "50%" : "40%",
    width: "88%",
    height: "12%",
    fill_color: brand.color,
    font_family: "Bricolage",
    font_weight: "800",
    font_size: "96px",
    font_size_minimum: "48px",
    font_size_maximum: "120px",
    line_height: "100%",
    text_wrap: true,
    horizontal_alignment: "center",
    vertical_alignment: "50%",
    text: brand.displayName,
  });

  // Sottotitoli opzionali: 3 chunk del testo bozza, uno per clip.
  if (draft.enableSubtitles && draft.body) {
    const chunks = splitBodyIntoChunks(draft.body, clips.length);
    chunks.forEach((text, i) => {
      elements.push({
        name: `subtitle_${i + 1}`,
        type: "text",
        track: 9,
        time: i * CLIP_DURATION + 0.5,
        duration: CLIP_DURATION - 1,
        x_anchor: "50%",
        y_anchor: "50%",
        x: "50%",
        y: "90%",
        width: "90%",
        height: "8%",
        fill_color: "#ffffff",
        font_family: "Inter",
        font_weight: "500",
        font_size: "36px",
        horizontal_alignment: "center",
        vertical_alignment: "50%",
        text,
      });
    });
  }

  // Audio track (musica royalty-free a volume basso) se specificata.
  if (draft.musicUrl) {
    elements.push({
      name: "music",
      type: "audio",
      track: 10,
      time: 0,
      duration: totalDuration,
      source: draft.musicUrl,
      volume: 0.1,
      trim_start: 0,
      trim_duration: totalDuration,
    });
  }

  return {
    output_format: "mp4",
    width: 1080,
    height: 1920,
    duration: totalDuration,
    frame_rate: 25,
    elements,
  };
}

function splitBodyIntoChunks(text: string, count: number): string[] {
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean) return [];
  // Split per frase, poi raggruppa in `count` chunk approssimativi.
  const sentences = clean.split(/(?<=[.!?])\s+/);
  const perChunk = Math.max(1, Math.ceil(sentences.length / count));
  const chunks: string[] = [];
  for (let i = 0; i < count; i++) {
    const c = sentences.slice(i * perChunk, (i + 1) * perChunk).join(" ").slice(0, 120);
    chunks.push(c);
  }
  return chunks;
}

// ────────────────────────────────────────────────────────────────────────
// Spot 15s premium (FASE 3).
// Timeline (totale 15s):
//   0-2s   HOOK: titolo animato parola-per-parola (brand font grande)
//   2-9s   OFFERTA: 2-3 clip con tagli a tempo musica + badge prezzo +
//          sottotitolo auto-fit 3 righe
//   9-12s  DETTAGLIO: clip extra o foto con riepilogo offerta
//   12-15s CLOSING: logo brand + CTA + indirizzo/telefono
// Ken Burns 1.0->1.15 sulle foto, cross-fade implicito tra clip (tracce
// sovrapposte di 0.3s). Musica low-volume (0.15) con fade-out finale.
// ────────────────────────────────────────────────────────────────────────

// Blocco AN round 4: whitelist dei font Creatomate GARANTITI. "Bricolage"
// e altri font non in questa lista fanno fallback a Montserrat (sempre
// disponibile), evitando testi minuscoli o resi male perché il font
// serverless non viene caricato.
const CREATOMATE_SAFE_FONTS = new Set([
  "Montserrat",
  "Roboto",
  "Inter",
  "Open Sans",
  "Lato",
  "Poppins",
  "Playfair Display",
  "Oswald",
  "Raleway",
  "PT Sans",
]);
function safeFont(requested: string | null | undefined): string {
  const name = (requested ?? "").trim();
  if (name && CREATOMATE_SAFE_FONTS.has(name)) return name;
  return "Montserrat";
}

export function spot15sPremiumSource(
  brand: DefaultBrandContext,
  draft: ReelMultiClipDraftContext,
): Record<string, unknown> {
  const clips = draft.clips.slice(0, 4);
  if (clips.length < 1) {
    throw new Error("Spot 15s premium richiede almeno 1 media.");
  }
  const elements: Array<Record<string, unknown>> = [];
  // Round 4: brandFont con fallback su Montserrat se non in whitelist.
  // Prima "Bricolage" causava testi renderizzati minuscoli perché
  // Creatomate non lo aveva.
  const brandFont = safeFont(brand.fontFamily);
  const hasMusic = Boolean(draft.musicUrl);
  const clipVol = hasMusic ? 0.2 : 0.7;

  // ─── Scene timing ────────────────────────────────────────────────────
  // Dividiamo 15s in 4 scene. Cross-fade implicito di 0.3s tra scene (il
  // clip successivo inizia 0.3s prima della fine del precedente).
  const SCENE = {
    hookStart: 0,
    hookEnd: 2,
    offerStart: 1.7,
    offerEnd: 9,
    detailStart: 8.7,
    detailEnd: 12,
    closingStart: 11.7,
    closingEnd: 15,
  };

  // Round 5 fix: backdrop brand.color a tutta pagina su track 0 sotto i
  // bg_i. Serve a evitare bordi neri su scene con immagini ad aspect
  // ratio diverso (es. quadrata 1:1 su canvas 9:16): se fit:cover fallisce
  // o l'immagine ha trasparenza, il brand color riempie invece del nero.
  elements.push({
    name: "spot_backdrop",
    type: "shape",
    track: 0,
    time: 0,
    duration: SCENE.closingEnd,
    x_anchor: "0%",
    y_anchor: "0%",
    x: "0%",
    y: "0%",
    width: "100%",
    height: "100%",
    fill_color: brand.color,
    path: "M 0 0 L 100 0 L 100 100 L 0 100 Z",
  });

  // ─── Backround media stream (track 1): clip in sequenza con overlap ──
  // Usiamo i clip disponibili ruotandoli. L'ultima scena (closing) ha
  // sfondo colorato del brand con fade-in del logo sopra, niente media.
  const bgScenes = [
    { start: SCENE.hookStart, end: SCENE.hookEnd, clipIdx: 0 },
    { start: SCENE.offerStart, end: SCENE.offerEnd, clipIdx: 1 % clips.length },
    { start: SCENE.detailStart, end: SCENE.detailEnd, clipIdx: 2 % clips.length },
  ];
  bgScenes.forEach((scene, i) => {
    const clip = clips[scene.clipIdx];
    if (!clip) return;
    const duration = scene.end - scene.start;
    if (clip.type === "video") {
      // Round 4: loop:true — se il video sorgente dura meno della scena
      // (es. Veo 8s in una scena 7.3s è OK, ma clip Kling 5s in scena 7.3s
      // lasciava schermo nero). loop:true fa ripartire il video.
      // Omettiamo trim_duration: Creatomate usa la duration della scena.
      elements.push({
        name: `bg_${i}`,
        type: "video",
        track: 1,
        time: scene.start,
        duration,
        x_anchor: "0%",
        y_anchor: "0%",
        x: "0%",
        y: "0%",
        width: "100%",
        height: "100%",
        fit: "cover",
        source: clip.url,
        volume: clipVol,
        loop: true,
        trim_start: 0,
        animations: [
          { time: 0, duration: 0.4, easing: "linear", type: "fade" },
          { time: duration - 0.4, duration: 0.4, easing: "linear", type: "fade", reversed: true },
        ],
      });
    } else {
      // Round 4: anchor top-left (0%,0%) + fit:cover affidabile per
      // riempire il frame 1080x1920. Prima con 50%,50% le immagini
      // piccole apparivano al centro invece che scalare a tutto frame.
      elements.push({
        name: `bg_${i}`,
        type: "image",
        track: 1,
        time: scene.start,
        duration,
        x_anchor: "0%",
        y_anchor: "0%",
        x: "0%",
        y: "0%",
        width: "100%",
        height: "100%",
        fit: "cover",
        source: clip.url,
        animations: [
          {
            time: 0,
            duration,
            easing: "linear",
            type: "scale",
            x_scale: 1.0,
            y_scale: 1.0,
            x_scale_end: 1.12,
            y_scale_end: 1.12,
          },
          { time: 0, duration: 0.4, easing: "linear", type: "fade" },
          { time: duration - 0.4, duration: 0.4, easing: "linear", type: "fade", reversed: true },
        ],
      });
    }
  });

  // Closing scene: sfondo colore brand (il logo + CTA + contatti vanno sopra).
  elements.push({
    name: "closing_bg",
    type: "shape",
    track: 1,
    time: SCENE.closingStart,
    duration: SCENE.closingEnd - SCENE.closingStart,
    x_anchor: "50%",
    y_anchor: "50%",
    x: "50%",
    y: "50%",
    width: "100%",
    height: "100%",
    fill_color: brand.color,
    path: "M 0 0 L 100 0 L 100 100 L 0 100 Z",
  });

  // ─── HOOK (0-2s): titolo parola-per-parola ───────────────────────────
  // Overlay scuro per leggibilita' durante l'hook.
  elements.push({
    name: "hook_overlay",
    type: "shape",
    track: 2,
    time: SCENE.hookStart,
    duration: SCENE.hookEnd - SCENE.hookStart,
    x_anchor: "0%",
    y_anchor: "0%",
    x: "0%",
    y: "0%",
    width: "100%",
    height: "100%",
    fill_color: "rgba(0,0,0,0.35)",
    path: "M 0 0 L 100 0 L 100 100 L 0 100 Z",
  });
  // Titolo intero: una riga centrale, animato con fade+scale (vero
  // word-by-word richiederebbe N elementi, qui approssimiamo con scale-in
  // che riempie il frame in 0.6s + sostegno fino a 2s).
  const hookTitle = (draft.shortTitle || brand.displayName).toUpperCase();
  elements.push({
    name: "hook_title",
    type: "text",
    track: 3,
    time: SCENE.hookStart,
    duration: SCENE.hookEnd - SCENE.hookStart,
    x_anchor: "50%",
    y_anchor: "50%",
    x: "50%",
    y: "50%",
    width: "92%",
    height: "40%",
    fill_color: "#ffffff",
    stroke_color: brand.color,
    stroke_width: "3px",
    font_family: brandFont,
    font_weight: "900",
    font_size: "160px",
    font_size_minimum: "60px",
    font_size_maximum: "180px",
    line_height: "100%",
    text_wrap: true,
    horizontal_alignment: "center",
    vertical_alignment: "50%",
    text: hookTitle,
    animations: [
      {
        time: 0,
        duration: 0.6,
        easing: "cubic-out",
        type: "scale",
        x_scale: 0.6,
        y_scale: 0.6,
        x_scale_end: 1.0,
        y_scale_end: 1.0,
      },
      { time: 0, duration: 0.3, easing: "linear", type: "fade" },
    ],
  });

  // ─── OFFERTA (1.7-9s): badge prezzo + sottotitolo auto-fit ──────────
  // Backdrop semi-trasparente in basso per il sottotitolo.
  elements.push({
    name: "offer_text_backdrop",
    type: "shape",
    track: 2,
    time: SCENE.offerStart,
    duration: SCENE.offerEnd - SCENE.offerStart,
    x_anchor: "0%",
    y_anchor: "0%",
    x: "0%",
    y: "62%",
    width: "100%",
    height: "38%",
    fill_color: "rgba(0,0,0,0.5)",
    path: "M 0 0 L 100 0 L 100 100 L 0 100 Z",
  });
  // Badge prezzo in alto a destra. Round 5 fix: il badge continuava a
  // uscire VUOTO anche dopo round 2. Il round 2 splittava priceOrOffer su
  // "—"/"-"/"·" ma con regex che consumava il separatore → se Andrea
  // scriveva "50 €" era ok, ma "- 50 €" o "·50€" diventava badge vuoto
  // (head="" → fallback a slice(0,30) ma la stringa originale e' corta
  // e il test_wrap:true su 46% con min 22px andava comunque in overflow
  // per font Bricolage/Montserrat con glyph €). Soluzione:
  //   1) niente split: tutto il priceOrOffer va nel badge intero;
  //   2) font Inter (sans-serif completo, buon supporto €$£¥%);
  //   3) min 18px per forzare il fit su qualsiasi lunghezza <=40 char;
  //   4) la "coda" diventa semplicemente irrilevante: 40 char al massimo.
  if (draft.priceOrOffer) {
    const badgeText = draft.priceOrOffer.trim().slice(0, 40);
    elements.push({
      name: "price_badge_bg",
      type: "shape",
      track: 3,
      time: SCENE.offerStart,
      duration: SCENE.offerEnd - SCENE.offerStart,
      x_anchor: "100%",
      y_anchor: "0%",
      x: "95%",
      y: "8%",
      width: "46%",
      height: "14%",
      fill_color: brand.color,
      path: "M 0 0 L 100 0 L 100 100 L 0 100 Z",
      animations: [
        {
          time: 0,
          duration: 0.4,
          easing: "cubic-out",
          type: "scale",
          x_scale: 0.6,
          y_scale: 0.6,
          x_scale_end: 1.0,
          y_scale_end: 1.0,
        },
      ],
    });
    elements.push({
      name: "price_badge",
      type: "text",
      track: 4,
      time: SCENE.offerStart,
      duration: SCENE.offerEnd - SCENE.offerStart,
      x_anchor: "100%",
      y_anchor: "0%",
      x: "95%",
      y: "8%",
      width: "46%",
      height: "14%",
      fill_color: "#ffffff",
      // Round 5: font Inter per garantire glyph € $ £ ¥ % su qualsiasi brand.
      font_family: "Inter",
      font_weight: "800",
      font_size: "72px",
      font_size_minimum: "18px",
      font_size_maximum: "88px",
      line_height: "100%",
      text_wrap: true,
      horizontal_alignment: "center",
      vertical_alignment: "50%",
      text: badgeText,
    });
  }
  // Sottotitolo offerta: fino a 3 righe con auto-fit.
  elements.push({
    name: "offer_subtitle",
    type: "text",
    track: 4,
    time: SCENE.offerStart,
    duration: SCENE.offerEnd - SCENE.offerStart,
    x_anchor: "50%",
    y_anchor: "50%",
    x: "50%",
    y: "80%",
    width: "92%",
    height: "30%",
    fill_color: "#ffffff",
    font_family: "Inter",
    font_weight: "600",
    font_size: "56px",
    font_size_minimum: "28px",
    font_size_maximum: "64px",
    line_height: "120%",
    text_wrap: true,
    horizontal_alignment: "center",
    vertical_alignment: "50%",
    text: (draft.body || draft.shortTitle || "").slice(0, 180),
    animations: [{ time: 0, duration: 0.4, easing: "linear", type: "fade" }],
  });

  // ─── DETTAGLIO (8.7-12s): extra body text leggibile ──────────────────
  elements.push({
    name: "detail_text_backdrop",
    type: "shape",
    track: 2,
    time: SCENE.detailStart,
    duration: SCENE.detailEnd - SCENE.detailStart,
    x_anchor: "0%",
    y_anchor: "0%",
    x: "0%",
    y: "60%",
    width: "100%",
    height: "40%",
    fill_color: "rgba(0,0,0,0.55)",
    path: "M 0 0 L 100 0 L 100 100 L 0 100 Z",
  });
  // Dettaglio: seconda parte del body.
  const detailText = (() => {
    const b = (draft.body || "").trim();
    if (b.length <= 180) return b;
    return b.slice(180, 360);
  })();
  if (detailText.length > 0) {
    elements.push({
      name: "detail_text",
      type: "text",
      track: 3,
      time: SCENE.detailStart,
      duration: SCENE.detailEnd - SCENE.detailStart,
      x_anchor: "50%",
      y_anchor: "50%",
      x: "50%",
      y: "80%",
      width: "92%",
      height: "32%",
      fill_color: "#ffffff",
      font_family: "Inter",
      font_weight: "500",
      font_size: "52px",
      font_size_minimum: "26px",
      font_size_maximum: "60px",
      line_height: "125%",
      text_wrap: true,
      horizontal_alignment: "center",
      vertical_alignment: "50%",
      text: detailText,
      animations: [{ time: 0, duration: 0.4, easing: "linear", type: "fade" }],
    });
  }

  // ─── CLOSING (11.7-15s) — Round 4 redesign ────────────────────────────
  // Problema: era un fondo verde piatto con "Officina" piccolo in alto a
  // sx + un rettangolo bianco con "PRENOTA ORA" minuscolo.
  // Nuovo layout centrato, grosso, leggibile:
  //  - Sfondo: shape brand.color + overlay gradient (shape nero semi-trasp
  //    in alto per profondità).
  //  - Logo (se presente): grande 75% width centrato 25% dall'alto.
  //  - Nome brand: SOTTO il logo se c'è logo, altrimenti GIGANTE al 30%.
  //  - CTA: pill bianca 80% width, 13% height, con testo brand.color
  //    molto grosso al 65% y.
  //  - Contatti: se presenti, sotto il bottone al 85% y.
  const closingDuration = SCENE.closingEnd - SCENE.closingStart;
  // Gradient overlay scuro sopra lo sfondo brand (dà profondità,
  // altrimenti era un piatto verde).
  elements.push({
    name: "closing_gradient",
    type: "shape",
    track: 19,
    time: SCENE.closingStart,
    duration: closingDuration,
    x_anchor: "0%",
    y_anchor: "0%",
    x: "0%",
    y: "0%",
    width: "100%",
    height: "40%",
    fill_color: "rgba(0,0,0,0.25)",
    path: "M 0 0 L 100 0 L 100 100 L 0 100 Z",
  });
  if (brand.logoUrl) {
    elements.push({
      name: "closing_logo",
      type: "image",
      track: 20,
      time: SCENE.closingStart + 0.2,
      duration: closingDuration - 0.2,
      x_anchor: "50%",
      y_anchor: "50%",
      x: "50%",
      y: "25%",
      width: "75%",
      height: "28%",
      fit: "contain",
      source: brand.logoUrl,
      animations: [
        {
          time: 0,
          duration: 0.6,
          easing: "cubic-out",
          type: "scale",
          x_scale: 0.7,
          y_scale: 0.7,
          x_scale_end: 1.0,
          y_scale_end: 1.0,
        },
        { time: 0, duration: 0.4, easing: "linear", type: "fade" },
      ],
    });
    elements.push({
      name: "closing_brand_name",
      type: "text",
      track: 21,
      time: SCENE.closingStart + 0.4,
      duration: closingDuration - 0.4,
      x_anchor: "50%",
      y_anchor: "50%",
      x: "50%",
      y: "45%",
      width: "92%",
      height: "10%",
      fill_color: "#ffffff",
      font_family: brandFont,
      font_weight: "800",
      font_size: "72px",
      font_size_minimum: "40px",
      font_size_maximum: "80px",
      line_height: "100%",
      text_wrap: true,
      horizontal_alignment: "center",
      vertical_alignment: "50%",
      text: brand.displayName.toUpperCase(),
    });
  } else {
    // No logo → nome brand GIGANTE centrato in alto.
    elements.push({
      name: "closing_brand_name_big",
      type: "text",
      track: 21,
      time: SCENE.closingStart + 0.2,
      duration: closingDuration - 0.2,
      x_anchor: "50%",
      y_anchor: "50%",
      x: "50%",
      y: "30%",
      width: "92%",
      height: "32%",
      fill_color: "#ffffff",
      font_family: brandFont,
      font_weight: "900",
      font_size: "180px",
      font_size_minimum: "80px",
      font_size_maximum: "220px",
      line_height: "100%",
      text_wrap: true,
      horizontal_alignment: "center",
      vertical_alignment: "50%",
      text: brand.displayName.toUpperCase(),
      animations: [
        {
          time: 0,
          duration: 0.6,
          easing: "cubic-out",
          type: "scale",
          x_scale: 0.7,
          y_scale: 0.7,
          x_scale_end: 1.0,
          y_scale_end: 1.0,
        },
        { time: 0, duration: 0.4, easing: "linear", type: "fade" },
      ],
    });
  }
  // Round 5: CTA pill ARROTONDATA (SVG path con corner radius 15% per
  // effetto capsula) + shadow per profondita' + pulse animation discreto
  // (scale 1.0→1.04→1.0 ogni 1.4s) per chiamare all'azione.
  // Path pill: rettangolo con 4 angoli arrotondati via quadratic bezier.
  // La "15" % qui approssima height/2 su un rapporto ~80%×13% in 9:16.
  const PILL_PATH =
    "M 15 0 L 85 0 Q 100 0 100 50 Q 100 100 85 100 L 15 100 Q 0 100 0 50 Q 0 0 15 0 Z";
  elements.push({
    name: "closing_cta_button_bg",
    type: "shape",
    track: 22,
    time: SCENE.closingStart + 0.6,
    duration: closingDuration - 0.6,
    x_anchor: "50%",
    y_anchor: "50%",
    x: "50%",
    y: "68%",
    width: "80%",
    height: "13%",
    fill_color: "#ffffff",
    path: PILL_PATH,
    shadow_color: "rgba(0,0,0,0.35)",
    shadow_blur: "20px",
    shadow_x: "0px",
    shadow_y: "8px",
    animations: [
      {
        time: 0,
        duration: 0.4,
        easing: "cubic-out",
        type: "scale",
        x_scale: 0.85,
        y_scale: 0.85,
        x_scale_end: 1.0,
        y_scale_end: 1.0,
      },
      { time: 0, duration: 0.3, easing: "linear", type: "fade" },
      // Pulse sottile continuo: 4% zoom in/out ogni 1.4s.
      {
        time: 0.4,
        duration: closingDuration - 1.0,
        easing: "sinusoidal",
        type: "scale",
        x_scale: 1.0,
        y_scale: 1.0,
        x_scale_end: 1.04,
        y_scale_end: 1.04,
        repeat: true,
      },
    ],
  });
  elements.push({
    name: "closing_cta",
    type: "text",
    track: 23,
    time: SCENE.closingStart + 0.6,
    duration: closingDuration - 0.6,
    x_anchor: "50%",
    y_anchor: "50%",
    x: "50%",
    y: "68%",
    width: "76%",
    height: "13%",
    fill_color: brand.color,
    font_family: brandFont,
    font_weight: "900",
    font_size: "84px",
    font_size_minimum: "44px",
    font_size_maximum: "96px",
    line_height: "100%",
    text_wrap: true,
    horizontal_alignment: "center",
    vertical_alignment: "50%",
    text: (draft.ctaText || "Scopri di più").toUpperCase(),
  });
  // Contatti: address + phone (se presenti). In fondo, su track dedicato.
  const contacts = [brand.address, brand.phone].filter((s): s is string => Boolean(s?.trim()));
  if (contacts.length > 0) {
    elements.push({
      name: "closing_contacts",
      type: "text",
      track: 24,
      time: SCENE.closingStart + 0.8,
      duration: closingDuration - 0.8,
      x_anchor: "50%",
      y_anchor: "50%",
      x: "50%",
      y: "86%",
      width: "92%",
      height: "10%",
      fill_color: "#ffffff",
      font_family: "Inter",
      font_weight: "600",
      font_size: "44px",
      font_size_minimum: "26px",
      font_size_maximum: "52px",
      line_height: "120%",
      text_wrap: true,
      horizontal_alignment: "center",
      vertical_alignment: "50%",
      text: contacts.join("  ·  "),
    });
  }

  // ─── Musica di sottofondo ────────────────────────────────────────────
  if (draft.musicUrl) {
    elements.push({
      name: "music",
      type: "audio",
      track: 10,
      time: 0,
      duration: 15,
      source: draft.musicUrl,
      volume: 0.15,
      trim_start: 0,
      trim_duration: 15,
      animations: [
        { time: 14, duration: 1, easing: "linear", type: "fade", reversed: true },
      ],
    });
  }

  return {
    output_format: "mp4",
    width: 1080,
    height: 1920,
    duration: 15,
    frame_rate: 25,
    elements,
  };
}

export function sourceForVariant(
  variant: DefaultVariant,
  brand: DefaultBrandContext,
  draft: DefaultDraftContext,
): Record<string, unknown> {
  if (variant === "square_post") return squarePostSource(brand, draft);
  if (variant === "story_reel") return storyReelSource(brand, draft);
  if (variant === "reel_15s_multi") {
    // reel_15s_multi richiede draft di tipo ReelMultiClipDraftContext.
    // Il caller DEVE averlo arricchito con clips[]; se no, errore chiaro.
    const multi = draft as ReelMultiClipDraftContext;
    if (!Array.isArray(multi.clips) || multi.clips.length < 2) {
      throw new Error("reel_15s_multi richiede almeno 2 media dalla Libreria.");
    }
    return reelMultiClipSource(brand, multi);
  }
  if (variant === "spot_15s_premium") {
    const multi = draft as ReelMultiClipDraftContext;
    if (!Array.isArray(multi.clips) || multi.clips.length < 1) {
      throw new Error("spot_15s_premium richiede almeno 1 media dalla Libreria.");
    }
    return spot15sPremiumSource(brand, multi);
  }
  return posterA4Source(brand, draft);
}
