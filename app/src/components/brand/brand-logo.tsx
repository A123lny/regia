// Marchio: logo se caricato, altrimenti iniziali su sfondo del colore
// del marchio. Blocco AU: prima mostrava icona immagine vuota — sostituito
// con fallback testuale piu' identificativo.

type Size = "xs" | "sm" | "md" | "lg" | "xl";

const SIZE_MAP: Record<Size, { box: string; text: string }> = {
  xs: { box: "h-4 w-4", text: "text-[8px]" },
  sm: { box: "h-6 w-6", text: "text-[10px]" },
  md: { box: "h-8 w-8", text: "text-xs" },
  lg: { box: "h-12 w-12", text: "text-sm" },
  xl: { box: "h-16 w-16", text: "text-base" },
};

type Props = {
  logoUrl: string | null;
  name: string;
  size?: Size;
  className?: string;
  rounded?: "full" | "md" | "lg";
  /** Blocco AU: colore del marchio per sfondo delle iniziali quando il
   *  logo manca. Se assente, usa un grigio neutro. */
  brandColor?: string;
};

function initialsFromName(name: string): string {
  const parts = name.trim().split(/\s+/).slice(0, 2);
  const letters = parts.map((p) => p[0] ?? "").join("");
  return letters.toUpperCase() || "?";
}

// Determina se il contrasto con bianco è sufficiente per il testo bianco,
// altrimenti usa testo scuro. Approssimazione basata su luminance semplice.
function pickTextColor(bgHex: string): string {
  const h = bgHex.replace("#", "");
  if (h.length !== 6) return "#ffffff";
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance > 0.6 ? "#111111" : "#ffffff";
}

export function BrandLogo({
  logoUrl,
  name,
  size = "md",
  className = "",
  rounded = "md",
  brandColor,
}: Props) {
  const s = SIZE_MAP[size];
  const roundedClass =
    rounded === "full" ? "rounded-full" : rounded === "lg" ? "rounded-lg" : "rounded-md";

  if (logoUrl) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={logoUrl}
        alt={`Logo ${name}`}
        className={`${s.box} ${roundedClass} object-cover border border-border ${className}`}
      />
    );
  }

  // Fallback: iniziali su sfondo del brand color (se dato), altrimenti grigio.
  const bg = brandColor && /^#[0-9a-fA-F]{6}$/.test(brandColor) ? brandColor : "#e5e7eb";
  const fg = brandColor && /^#[0-9a-fA-F]{6}$/.test(brandColor) ? pickTextColor(brandColor) : "#6b7280";
  return (
    <div
      className={`${s.box} ${s.text} ${roundedClass} flex items-center justify-center border border-border font-semibold ${className}`}
      style={{ backgroundColor: bg, color: fg }}
      title={name}
      aria-label={`Iniziali di ${name}`}
    >
      {initialsFromName(name)}
    </div>
  );
}
