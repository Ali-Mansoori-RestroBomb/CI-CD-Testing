const BOLD_FALLBACK_CHAR_W = 9;
let ctx;
const widths = new Map(); // the board recalculates every 15 s: only measure a name once
const MAX_CACHED = 5000;

/**
 * A row's text width in px, from the browser's own font metrics, so the board can
 * budget exactly where a dish name wraps. Measured bold, slightly wider than the
 * row's mostly regular text: a row budgeted too tall costs nothing, one budgeted
 * too short clips a dish off the card.
 */
export function measureRowText(text) {
  if (ctx === undefined) {
    try {
      ctx = document.createElement('canvas').getContext('2d') || null;
      if (ctx) ctx.font = `700 16px ${getComputedStyle(document.body).fontFamily || 'sans-serif'}`;
    } catch {
      ctx = null;
    }
  }
  if (!ctx) return text.length * BOLD_FALLBACK_CHAR_W;
  let w = widths.get(text);
  if (w === undefined) {
    if (widths.size >= MAX_CACHED) widths.clear();
    w = ctx.measureText(text).width;
    widths.set(text, w);
  }
  return w;
}
