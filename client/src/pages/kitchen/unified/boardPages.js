/**
 * The unified board fits one screen and never scrolls: a fixed grid of equal
 * slots sized from the space available, and the cards split into pages. Pure,
 * so pagination and the D-pad geometry are tested without a layout engine
 * (jsdom has none) and always agree with what is drawn — UnifiedBoard places
 * every card at the exact col/row computed here.
 *
 * Rules:
 *  - cols = how many MIN_CARD_W slots fit across, rows = how many MIN_CARD_H
 *    fit down (each at least 1); the grid then stretches them to fill the space.
 *    A 960×540 TV inside KdsDeviceLayout gets 4×2, each slot holding 3 item rows.
 *  - Every card takes exactly one slot, so every card is the same rectangle and
 *    a page always holds cols × rows orders, placed row-major in board order
 *    (oldest first, never re-sorted).
 *  - A ticket with more rows than its slot holds shows the rows that fit and a
 *    final "+N more" row that opens the full ticket (visibleRows / moreCount).
 *
 * Item rows are one line each (ellipsis), so a row's height is a constant.
 */
// TicketCard chrome: border-2 (4) + p-2 (16) + header h-6 (24) + mb-1 (4)
// + pt-1 (4) + All done h-11 (44). Change TicketCard, change this.
const CHROME = 96;
const ROW_H = 42;  // one item row: h-[38px] + space-y-1 (4)
const ROW_GAP = 4; // the space-y-1 the last row does not have
/** A slot is never shorter than a card showing this many item rows. */
export const MIN_SLOT_ROWS = 3;

export const BOARD_DEFAULTS = Object.freeze({
  minCardW: 200,
  minCardH: CHROME + MIN_SLOT_ROWS * ROW_H - ROW_GAP, // 218
  gap: 8,          // grid gap-2
  chrome: CHROME,
  rowHeight: ROW_H,
  rowGap: ROW_GAP,
  fallbackCols: 4,
});

/** How a card fits one slot: whole, or cut with a "+N more" row. */
function fitIn(rowCount, extraPx, slotH, d) {
  const cap = Math.max(1, Math.floor((slotH - d.chrome - (extraPx || 0) + d.rowGap) / d.rowHeight));
  if (rowCount <= cap) return { visibleRows: rowCount, moreCount: 0 };
  // The "+N more" row takes the last place, so it always hides at least 2 rows.
  const visibleRows = cap - 1;
  return { visibleRows, moreCount: rowCount - visibleRows };
}

export function computeBoardPages({ width, height, cards = [], ...opts } = {}) {
  const d = { ...BOARD_DEFAULTS, ...Object.fromEntries(Object.entries(opts).filter(([, v]) => v != null)) };
  const measured = width > 0 && height > 0;

  if (!measured) {
    // No layout yet (first paint, or jsdom): one page, every card whole. The
    // board re-runs this as soon as it has a size.
    const cols = d.fallbackCols;
    const page = cards.map((c, i) => ({
      id: c.id, col: i % cols, row: Math.floor(i / cols), visibleRows: c.rowCount || 0, moreCount: 0,
    }));
    return { measured, cols, rows: Math.max(1, Math.ceil(cards.length / cols)), slotCapacityRows: null, pages: [page] };
  }

  const cols = Math.max(1, Math.floor((width + d.gap) / (d.minCardW + d.gap)));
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
      ...fitIn(card.rowCount || 0, card.extraPx, slotH, d),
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
