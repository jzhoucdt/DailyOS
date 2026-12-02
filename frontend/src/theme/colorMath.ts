export type Rgb = [number, number, number];

const FULL_HEX = /^#?([0-9a-f]{6})$/i;
const SHORT_HEX = /^#?([0-9a-f]{3})$/i;

/** Returns an upper-case `#RRGGBB`, or null when the input is not a valid 3/6-digit hex colour. */
export function normalizeHex(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  const value = input.trim();
  const short = SHORT_HEX.exec(value);
  const shortDigits = short?.[1];
  if (shortDigits) return `#${shortDigits.split('').map((c) => c + c).join('').toUpperCase()}`;
  const fullDigits = FULL_HEX.exec(value)?.[1];
  return fullDigits ? `#${fullDigits.toUpperCase()}` : null;
}

export function isValidHex(input: unknown): boolean {
  return normalizeHex(input) !== null;
}

export function hexToRgb(hex: string): Rgb {
  const normalized = normalizeHex(hex) ?? '#000000';
  return [
    parseInt(normalized.slice(1, 3), 16),
    parseInt(normalized.slice(3, 5), 16),
    parseInt(normalized.slice(5, 7), 16),
  ];
}

export function rgbToHex([r, g, b]: Rgb): string {
  const channel = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
  return `#${channel(r)}${channel(g)}${channel(b)}`.toUpperCase();
}

/** Linear mix: weight 0 returns `a`, weight 1 returns `b`. */
export function mix(a: string, b: string, weight: number): string {
  const w = Math.max(0, Math.min(1, weight));
  const [ar, ag, ab] = hexToRgb(a);
  const [br, bg, bb] = hexToRgb(b);
  return rgbToHex([ar + (br - ar) * w, ag + (bg - ag) * w, ab + (bb - ab) * w]);
}

export function rgba(hex: string, alpha: number): string {
  const [r, g, b] = hexToRgb(hex);
  return `rgba(${r},${g},${b},${alpha})`;
}

/** WCAG relative luminance, 0 (black) to 1 (white). */
export function luminance(hex: string): number {
  const linear = (v: number) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const [r, g, b] = hexToRgb(hex);
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

export function contrastRatio(a: string, b: string): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** Picks white or dark ink, whichever reads better on the given background. */
export function readableOn(background: string, light = '#FFFFFF', dark = '#16171A'): string {
  return contrastRatio(background, light) >= contrastRatio(background, dark) ? light : dark;
}
