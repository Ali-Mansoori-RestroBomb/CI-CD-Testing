/**
 * Accent engine — one brand hex from the owner becomes a full usable palette.
 * Each theme keeps its own layout/typography; the accent tints its highlights.
 */

function hexToHsl(hex) {
  const m = /^#([0-9a-f]{6})$/i.exec(String(hex || '').trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  const r = ((n >> 16) & 255) / 255;
  const g = ((n >> 8) & 255) / 255;
  const b = (n & 255) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l };
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h;
  if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
  else if (max === g) h = ((b - r) / d + 2) / 6;
  else h = ((r - g) / d + 4) / 6;
  return { h: h * 360, s, l };
}

function hsl(h, s, l) {
  return `hsl(${Math.round(h)} ${Math.round(s * 100)}% ${Math.round(l * 100)}%)`;
}

function clamp(v, lo = 0, hi = 1) {
  return Math.min(hi, Math.max(lo, v));
}

/** Relative luminance heuristic → readable text color on the accent. */
function onColor({ h, s, l }) {
  return l > 0.62 ? '#1C1917' : '#FFFFFF';
}

/**
 * Build a palette from the owner's hex. Returns null when hex is absent/invalid
 * (themes then use their built-in defaults).
 *
 * accent      — the brand color as given
 * deep        — darker, for gradients/hover ends
 * deeper      — much darker, for ink/backgrounds in dark contexts
 * bright      — lighter, for foil highlights
 * soft        — very light tint, for washes/backgrounds
 * softer      — near-white tint
 * muted       — desaturated mid, for secondary text on light washes
 * onAccent    — readable text color on the accent itself
 */
export function buildAccent(hex) {
  const c = hexToHsl(hex);
  if (!c) return null;
  const { h, s, l } = c;
  return {
    accent: hsl(h, s, l),
    deep: hsl(h, clamp(s * 1.05), clamp(l * 0.72, 0.12)),
    deeper: hsl(h, clamp(s * 0.9), clamp(l * 0.32, 0.08, 0.24)),
    bright: hsl(h, clamp(s * 1.05), clamp(l + (1 - l) * 0.45)),
    soft: hsl(h, clamp(s * 0.75), clamp(0.92, l, 0.95)),
    softer: hsl(h, clamp(s * 0.6), 0.97),
    muted: hsl(h, clamp(s * 0.35), 0.45),
    onAccent: onColor(c),
    /** rgba of the raw accent at a given opacity — for borders/washes. */
    alpha: (a) => `hsl(${Math.round(h)} ${Math.round(s * 100)}% ${Math.round(l * 100)}% / ${a})`,
  };
}
