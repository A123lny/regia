// Default Creatomate sources (RenderScript JSON) usabili SENZA template
// pre-registrato nel pannello Creatomate. Permettono "Crea visual" di
// funzionare subito dopo l'attivazione dell'account.
//
// Ogni default è un oggetto source compatibile con l'API POST /v2/renders:
//   { output_format, width, height, duration?, elements: [...] }
//
// Doc: https://creatomate.com/docs/json/introduction

export type DefaultVariant = "square_post" | "story_reel" | "poster_a4" | "reel_15s_multi";

export const DEFAULT_VARIANT_LABELS: Record<DefaultVariant, string> = {
  square_post: "Post quadrato 1080×1080",
  story_reel: "Story / Reel 1080×1920 (video 8s)",
  poster_a4: "Locandina A4",
  reel_15s_multi: "Reel 15s multi-clip (2-4 media + musica)",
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
};

export type DefaultDraftContext = {
  shortTitle: string; // es. prima frase bozza
  body: string; // testo completo bozza
  ctaText?: string; // es. "Prenota ora"
  /** URL dell'immagine gia' allegata alla bozza. Se presente, viene usata
   * come sfondo (con overlay per leggibilita' del testo) invece del colore
   * solido del brand. */
  backgroundImageUrl?: string;
  /** Se true: il backgroundImageUrl e' in realta' un VIDEO (mp4). Il
   * renderer usa type="video" con trim invece di image + Ken Burns. */
  backgroundIsVideo?: boolean;
};

// IMPORTANTE: in Creatomate
//  - `track` deve essere un intero >=1 (<=1000). Elementi sullo stesso
//    track si sostituiscono a vicenda nel tempo: servono track DIVERSI
//    per una composizione statica (1=sfondo, 2=pannelli/immagini, 3+=testo/logo).
//  - l'anchor di default e' "50%" (centro). Se metti x=0 con anchor 50%,
//    il CENTRO dell'elemento sta a 0 del canvas -> l'elemento esce per 3/4.
//    Gestisco tutti gli elementi con anchor "0%" (top-left) + le
//    coordinate x/y/w/h sono percentuali del canvas rispetto allo spigolo
//    in alto a sinistra. Convenzione: il modello mentale e' uguale al CSS.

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
      // Loop: se il video sorgente e' piu' corto di STORY_DURATION,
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
  clips.forEach((clip, i) => {
    const startAt = i * CLIP_DURATION;
    if (clip.type === "video") {
      elements.push({
        name: `clip_${i + 1}`,
        type: "video",
        track: 1,
        time: startAt,
        duration: CLIP_DURATION,
        x_anchor: "0%",
        y_anchor: "0%",
        x: "0%",
        y: "0%",
        width: "100%",
        height: "100%",
        fit: "cover",
        source: clip.url,
        volume: clipVideoVolume,
        trim_start: 0,
        trim_duration: CLIP_DURATION,
      });
    } else {
      // Foto con Ken Burns: anchor top-left (0/0) come gli altri elementi
      // + x/y 0% + width/height 100% = riempie il frame 1080x1920. fit
      // "cover" ritaglia centralmente. Scale da 1.0 a 1.15 (Ken Burns).
      elements.push({
        name: `clip_${i + 1}`,
        type: "image",
        track: 1,
        time: startAt,
        duration: CLIP_DURATION,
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
    // Transizione cross-fade semplice: per robustezza la saltiamo in questa
    // versione (le animazioni custom Creatomate richiedono keys precise;
    // meglio nessuna transizione che una rotta che fa fallire il render).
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
  // Visibile sempre in clip 1 (NON condizionato da enableSubtitles che invece
  // regola i sottotitoli di ogni clip). Prima mancava totalmente.
  if (draft.body && draft.body.trim().length > 0) {
    elements.push({
      name: "title_subtitle",
      type: "text",
      track: 4,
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
      // Prezzo in zona ALTA-CENTRALE del frame: lascia tutta la fascia
      // bassa (70%-95%) libera per CTA + logo senza sovrapposizione.
      // Auto-fit: font parte grande e Creatomate lo riduce fino al min
      // se il testo e' lungo (max 3 righe prima di troncare).
      y: "40%",
      width: "88%",
      height: "32%",
      fill_color: "#ffffff",
      font_family: "Bricolage",
      font_weight: "800",
      font_size: "140px",
      // Min PIU' basso cosi' testi lunghi si leggono comunque
      // (prima 50px, ora 36px = 3 righe di prezzo lungo).
      font_size_minimum: "36px",
      font_size_maximum: "160px",
      line_height: "105%",
      text_wrap: true,
      // text_clip rimosso: lasciamo Creatomate ridurre il font invece di
      // troncare con "...". Con height 32% cap massimo altezza piu' alto.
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
  return posterA4Source(brand, draft);
}
