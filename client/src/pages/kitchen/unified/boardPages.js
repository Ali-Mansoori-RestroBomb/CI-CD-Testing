/**
 * The unified board fits one screen and never scrolls: a fixed grid of equal
 * slots sized from the space available, and the cards split into pages. Pure,
 * so pagination and the D-pad geometry are tested without a layout engine
 * (jsdom has none) and always agree with what is drawn — UnifiedBoard places
 * every card at the exact col/row computed here.
 *
 * Rules:
 *  - cols = how many MIN_CARD_W slots fit across, at most MAX_COLS, rows = how many
 *    MIN_CARD_H fit down (each at least 1); the grid then stretches them to fill the
 *    space, so a wider screen gets wider cards rather than more of them.
 *    A 960×540 TV inside KdsDeviceLayout gets 4×2, each slot holding 3 item rows.
 *  - Every card takes exactly one slot, so every card is the same rectangle and
 *    a page always holds cols × rows orders, placed row-major in board order
 *    (oldest first, never re-sorted).
 *  - A ticket with more rows than its slot holds shows the rows that fit and a
 *    final "+N more" row that opens the full ticket (visibleRows / moreCount).
 *
 * An item row is 38 px when its name fits one line. A long name wraps (up to 3
 * lines, then ellipsis: a cook has to read the whole dish) and a row with
 * instructions puts the note on its own line below (up to 2 lines, then ellipsis).
 * Both cost more, so `rows: [{ text, noteChars }]` lets this module count them
 * (`rowCount` alone means plain rows). `measure(text)` gives a text's width in px;
 * UnifiedBoard passes the browser's, tests use the estimate.
 */
// TicketCard chrome: border-2 (4) + p-2 (16) + header h-6 (24) + mb-1 (4)
// + pt-1 (4) + All done h-11 (44). Change TicketCard, change this.
const CHROME = 96;
const ROW_H = 42;  // one item row: h-[38px] + space-y-1 (4)
const ROW_GAP = 4; // the space-y-1 the last row does not have
// A row with a note: py-1 (8) + the item line (24) + up to 2 note lines (20 each,
// text-sm, ~7.5 px/char) across the row's text width (slot − border 4 − p-2 16
// − row px-2 16).
const NOTE_LINE_H = 20;
// Deliberately generous: a clipped row is a dish nobody sees. 9 px/char covers
// ALL-CAPS notes; anything past 70% of the width is budgeted as 2 lines to cover
// word-wrap waste and the "Saving…" marker beside the text.
const NOTE_CHAR_W = 9;
const NOTE_ONE_LINE_FILL = 0.7;
const NOTE_MAX_LINES = 2;
const ROW_INSET_X = 36;
// A row that is taller than one plain line: py-1 (8) + name lines (24 each, text-base).
const ROW_PY = 8;
const NAME_LINE_H = 24;
export const NAME_MAX_LINES = 3; // TicketCard's line-clamp-3
const NAME_CHAR_W = 9; // the estimate when there is no browser to measure with
const estimateWidth = (text) => text.length * NAME_CHAR_W;
/** A slot is never shorter than a card showing this many item rows. */
export const MIN_SLOT_ROWS = 3;

export const BOARD_DEFAULTS = Object.freeze({
  minCardW: 200,
  maxCols: 5,
  minCardH: CHROME + MIN_SLOT_ROWS * ROW_H - ROW_GAP, // 218
  gap: 8,          // grid gap-2
  chrome: CHROME,
  rowHeight: ROW_H,
  rowGap: ROW_GAP,
  fallbackCols: 4,
});

/** Lines a name takes wrapped by word into `textW`, as the browser wraps it. */
export function nameLines(text, textW, measure = estimateWidth) {
  if (!text) return 1;
  let lines = 1;
  let line = '';
  for (const word of text.split(/\s+/)) {
    const next = line ? `${line} ${word}` : word;
    if (measure(next) <= textW) { line = next; continue; }
    if (line) lines += 1;
    // A word wider than the line breaks across lines by itself.
    lines += Math.max(0, Math.ceil(measure(word) / textW) - 1);
    line = word;
  }
  return Math.min(lines, NAME_MAX_LINES);
}

/** Height one row costs on the board, including its space-y gap. */
export function rowPx(row, slotW, d = BOARD_DEFAULTS, measure = estimateWidth) {
  const textW = Math.max(40, (slotW || 200) - ROW_INSET_X);
  const name = nameLines(row?.text, textW, measure);
  if (!row?.noteChars) return name === 1 ? d.rowHeight : ROW_PY + name * NAME_LINE_H + d.rowGap;
  const notes = row.noteChars * NOTE_CHAR_W > textW * NOTE_ONE_LINE_FILL ? NOTE_MAX_LINES : 1;
  return ROW_PY + name * NAME_LINE_H + notes * NOTE_LINE_H + d.rowGap;
}

const heightsOf = (card, slotW, d) => (Array.isArray(card.rows)
  ? card.rows.map((r) => rowPx(r, slotW, d, d.measure))
  : Array.from({ length: Math.max(0, card.rowCount || 0) }, () => d.rowHeight));

/** How a card fits one slot: whole, or cut with a "+N more" row. */
function fitIn(heights, extraPx, slotH, d) {
  const base = d.chrome + (extraPx || 0) - d.rowGap;
  if (base + heights.reduce((a, b) => a + b, 0) <= slotH) return { visibleRows: heights.length, moreCount: 0 };
  let used = base + d.rowHeight; // the "+N more" row itself
  let k = 0;
  while (k < heights.length && used + heights[k] <= slotH) { used += heights[k]; k += 1; }
  // Never "+1 more": a row of the same size as the one it hides says nothing. But
  // never empty the card for it either: one tall row may be all a slot can show.
  if (heights.length - k === 1 && k > 1) k -= 1;
  return { visibleRows: k, moreCount: heights.length - k };
}

export function computeBoardPages({ width, height, cards = [], ...opts } = {}) {
  const d = { ...BOARD_DEFAULTS, ...Object.fromEntries(Object.entries(opts).filter(([, v]) => v != null)) };
  const measured = width > 0 && height > 0;

  if (!measured) {
    // No layout yet (first paint, or jsdom): one page, every card whole. The
    // board re-runs this as soon as it has a size.
    const cols = d.fallbackCols;
    const page = cards.map((c, i) => ({
      id: c.id, col: i % cols, row: Math.floor(i / cols), visibleRows: heightsOf(c, 0, d).length, moreCount: 0,
    }));
    return { measured, cols, rows: Math.max(1, Math.ceil(cards.length / cols)), slotCapacityRows: null, pages: [page] };
  }

  const cols = Math.min(d.maxCols, Math.max(1, Math.floor((width + d.gap) / (d.minCardW + d.gap))));
  const rows = Math.max(1, Math.floor((height + d.gap) / (d.minCardH + d.gap)));
  const slotW = (width - d.gap * (cols - 1)) / cols;
  const slotH = (height - d.gap * (rows - 1)) / rows;
  const slotCapacityRows = Math.max(0, Math.floor((slotH - d.chrome + d.rowGap) / d.rowHeight));
  const perPage = cols * rows;

  const pages = [];
  cards.forEach((card, i) => {
    const at = i % perPage;
    if (at === 0) pages.push([]);
    pages[pages.length - 1].push({
      id: card.id, col: at % cols, row: Math.floor(at / cols),
      ...fitIn(heightsOf(card, slotW, d), card.extraPx, slotH, d),
    });
  });
  if (!pages.length) pages.push([]);

  return { measured, cols, rows, slotW, slotH, slotCapacityRows, pages };
}

/** Which page holds the card `id` (-1 when it is on none). */
export function pageOf(pages, id) {
  return pages.findIndex((p) => p.some((c) => c.id === id));
}

/**
 * "+N new on page K": orders on a page other than the current one that were not
 * on the board before and whose page has not been viewed since they arrived.
 * `seen` is every id the board has shown on the current page (plus whatever was
 * there when the board first loaded).
 */
export function newOnPages(pages, seen, current) {
  const out = [];
  pages.forEach((p, i) => {
    if (i === current) return;
    const count = p.filter((c) => !seen.has(c.id)).length;
    if (count) out.push({ page: i, count });
  });
  return out;
}

/**
 * D-pad Right off the last column lands on the next page's first card on the
 * same grid row (else its first card); Left off the first column lands on the
 * previous page's last card on that row (else its last card).
 */
export function edgeTarget(page, dir, row) {
  if (!page?.length) return null;
  const onRow = page.filter((c) => c.row === row);
  if (dir === 'right') return (onRow[0] || page[0]).id;
  return (onRow[onRow.length - 1] || page[page.length - 1]).id;
}
