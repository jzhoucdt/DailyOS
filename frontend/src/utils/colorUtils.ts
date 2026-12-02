export function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const clean = hex.replace('#', '').trim();
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean.padEnd(6, '0').slice(0, 6);
  const num = parseInt(full, 16);
  if (Number.isNaN(num)) {
    return { r: 94, g: 155, b: 242 };
  }
  return {
    r: (num >> 16) & 255,
    g: (num >> 8) & 255,
    b: num & 255,
  };
}

export function hexToRgba(hex: string, alpha: number): string {
  const { r, g, b } = hexToRgb(hex);
  const clamped = Math.max(0, Math.min(1, alpha));
  return `rgba(${r}, ${g}, ${b}, ${clamped.toFixed(2)})`;
}

function rgbToHsl(r: number, g: number, b: number): { h: number; s: number; l: number } {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;

  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case rn:
        h = (gn - bn) / d + (gn < bn ? 6 : 0);
        break;
      case gn:
        h = (bn - rn) / d + 2;
        break;
      default:
        h = (rn - gn) / d + 4;
        break;
    }
    h /= 6;
  }

  return { h, s, l };
}

function hslToRgb(h: number, s: number, l: number): { r: number; g: number; b: number } {
  if (s === 0) {
    const v = Math.round(l * 255);
    return { r: v, g: v, b: v };
  }
  const hue2rgb = (p: number, q: number, t: number) => {
    let tn = t;
    if (tn < 0) tn += 1;
    if (tn > 1) tn -= 1;
    if (tn < 1 / 6) return p + (q - p) * 6 * tn;
    if (tn < 1 / 2) return q;
    if (tn < 2 / 3) return p + (q - p) * (2 / 3 - tn) * 6;
    return p;
  };
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return {
    r: Math.round(hue2rgb(p, q, h + 1 / 3) * 255),
    g: Math.round(hue2rgb(p, q, h) * 255),
    b: Math.round(hue2rgb(p, q, h - 1 / 3) * 255),
  };
}

/** Calm cool-slate for tasks without a tag, so tagged tasks stand out. */
export const NEUTRAL_TASK_COLOR = '#8A94A6';
export const TAG_FALLBACK_PALETTE = ['#809987', '#B78B78', '#788DAB', '#B49B70', '#9A88A4', '#6E9D9B', '#AF777D', '#88916F'];

/** A tag's own color, else a stable palette color derived from its id. */
export function resolveTagColor(id: string, colorHex: string | null | undefined): string {
  return colorHex ?? TAG_FALLBACK_PALETTE[[...id].reduce((sum, char) => sum + char.charCodeAt(0), 0) % TAG_FALLBACK_PALETTE.length]!;
}

export interface BlockSurfaceColors {
  background: string;
  border: string;
  accent: string;
  primary: string;
  secondary: string;
}

/**
 * Computes Apple Calendar / Notion Calendar inspired tonal block surfaces:
 * - Light mode: airy, crystal-clear pastel surface + crisp left accent bar + deep same-hue ink text (never muddy).
 * - Dark mode: calm low-glare muted jewel surface + luminous left accent bar + warm crisp white text.
 * Scales smoothly with user opacity slider (0.25..1.0).
 */
export function getBlockTextColors(
  hex: string,
  alpha: number,
  isDark: boolean
): BlockSurfaceColors {
  const clamped = Math.max(0.15, Math.min(1, alpha));

  if (hex.toLowerCase() === NEUTRAL_TASK_COLOR.toLowerCase()) {
    return isDark
      ? { background: 'rgba(42, 44, 48, 0.94)', border: 'rgba(138, 148, 166, 0.30)', accent: NEUTRAL_TASK_COLOR, primary: '#E4E7EC', secondary: 'rgba(228, 231, 236, 0.72)' }
      : { background: '#F2F4F7', border: 'rgba(138, 148, 166, 0.30)', accent: NEUTRAL_TASK_COLOR, primary: '#16171A', secondary: 'rgba(31, 35, 41, 0.70)' };
  }

  const { r, g, b } = hexToRgb(hex);
  const { h, s } = rgbToHsl(r, g, b);

  if (isDark) {
    // Muted low-glare jewel fill blended over warm charcoal (#242321)
    const mixRatio = 0.28 + clamped * 0.22; // 0.33 .. 0.50
    const bgR = Math.round(r * mixRatio + 36 * (1 - mixRatio));
    const bgG = Math.round(g * mixRatio + 35 * (1 - mixRatio));
    const bgB = Math.round(b * mixRatio + 33 * (1 - mixRatio));
    const surfaceAlpha = Math.min(0.96, 0.58 + clamped * 0.36);

    const accentRgb = hslToRgb(h, Math.min(0.82, Math.max(0.45, s)), 0.68);
    const titleRgb = hslToRgb(h, Math.min(0.35, s * 0.5), 0.94);

    return {
      background: `rgba(${bgR}, ${bgG}, ${bgB}, ${surfaceAlpha.toFixed(2)})`,
      border: `rgba(${accentRgb.r}, ${accentRgb.g}, ${accentRgb.b}, 0.26)`,
      accent: `rgb(${accentRgb.r}, ${accentRgb.g}, ${accentRgb.b})`,
      primary: `rgb(${titleRgb.r}, ${titleRgb.g}, ${titleRgb.b})`,
      secondary: `rgba(${titleRgb.r}, ${titleRgb.g}, ${titleRgb.b}, 0.76)`,
    };
  }

  // Light mode: crisp, clean pastel fill blended softly with pure white (#FFFFFF)
  // Higher slider opacity increases both tint richness and fill opacity cleanly without turning muddy
  const tintStrength = 0.16 + clamped * 0.22; // 0.21 .. 0.38
  const fillR = Math.round(r * tintStrength + 255 * (1 - tintStrength));
  const fillG = Math.round(g * tintStrength + 255 * (1 - tintStrength));
  const fillB = Math.round(b * tintStrength + 255 * (1 - tintStrength));
  const surfaceAlpha = Math.min(0.98, 0.56 + clamped * 0.42);

  // Crisp left accent bar (clean, balanced chroma)
  const accentRgb = hslToRgb(h, Math.min(0.84, Math.max(0.42, s)), 0.58);

  // Deep harmonious ink text of the exact same hue (WCAG AAA contrast on pastel fill)
  const inkRgb = hslToRgb(h, Math.min(0.68, Math.max(0.32, s * 0.85)), 0.25);

  return {
    background: `rgba(${fillR}, ${fillG}, ${fillB}, ${surfaceAlpha.toFixed(2)})`,
    border: `rgba(${accentRgb.r}, ${accentRgb.g}, ${accentRgb.b}, 0.24)`,
    accent: `rgb(${accentRgb.r}, ${accentRgb.g}, ${accentRgb.b})`,
    primary: `rgb(${inkRgb.r}, ${inkRgb.g}, ${inkRgb.b})`,
    secondary: `rgba(${inkRgb.r}, ${inkRgb.g}, ${inkRgb.b}, 0.74)`,
  };
}
