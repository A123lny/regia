// Default Creatomate sources (RenderScript JSON) usabili SENZA template
// pre-registrato nel pannello Creatomate. Permettono "Crea visual" di
// funzionare subito dopo l'attivazione dell'account.
//
// Ogni default è un oggetto source compatibile con l'API POST /v2/renders:
//   { output_format, width, height, duration?, elements: [...] }
//
// Doc: https://creatomate.com/docs/json/introduction

export type DefaultVariant = "square_post" | "story_reel" | "poster_a4";

export const DEFAULT_VARIANT_LABELS: Record<DefaultVariant, string> = {
  square_post: "Post quadrato 1080×1080",
  story_reel: "Story / Reel 1080×1920 (video 8s)",
  poster_a4: "Locandina A4",
};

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
   * solido del brand. L'utente puo' aspettarsi che il visual integri la
   * sua foto invece di cancellarla. */
  backgroundImageUrl?: string;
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
  const elements: Array<Record<string, unknown>> = [];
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

export function sourceForVariant(
  variant: DefaultVariant,
  brand: DefaultBrandContext,
  draft: DefaultDraftContext,
): Record<string, unknown> {
  if (variant === "square_post") return squarePostSource(brand, draft);
  if (variant === "story_reel") return storyReelSource(brand, draft);
  return posterA4Source(brand, draft);
}
