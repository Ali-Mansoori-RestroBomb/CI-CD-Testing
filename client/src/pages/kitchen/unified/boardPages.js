/**
 * The unified board fits one screen and never scrolls: a fixed grid of equal
 * slots sized from the space available, and the cards split into pages. Pure,
 * so pagination and the D-pad geometry are tested without a layout engine
 * (jsdom has none) and always agree with what is drawn — UnifiedBoard places
 * every card at the exact col/row computed here.
 *
 * Rules:
 *  - cols = how many MIN_CARD_W slots fit across, rows = how many MIN_CARD_H
 *    fit down (each at least 1). A 960×540 TV inside KdsDeviceLayout gets 4×2.
 *  - Cards are placed in board order (oldest first, never re-sorted), row-major,
 *    with a cursor that only moves forward — a later card never fills a hole
 *    before an earlier one, so reading order is always age order, across pages too.
 *  - A card that does not fit one slot takes two stacked slots (span 2). A span-2
 *    that would start on the last row goes to the next page (its cell stays empty).
 *  - A card that does not fit even two slots shows its first rows and a
 *    "+N more" row (visibleRows / moreCount) that opens the full ticket.
 *
 * Heights are estimates matching TicketCard's classes (see BOARD_DEFAULTS). They
 * err on the generous side: a row hidden by an under-estimate would be a dish the
 * kitchen never sees, an over-estimate only costs a slot.
 */
export const BOARD_DEFAULTS = Object.freeze({
  minCardW: 200,
  minCardH: 180,
  gap: 8,          // grid gap-2
  // TicketCard chrome: border-2 (4) + p-2 (16) + header (text-2xl leading-7 + the
  // 10px ORD line ≈ 41) + mb-1 (4) + mt-1 (4) + All done (56).
  chrome: 125,
  rowHeight: 60,   // one item row: min-h-[56px] + space-y-1 (4)
  rowGap: 4,       // the space-y-1 the last row does not have
  // Text metrics for wrapping estimates. Measured in Chrome at 960×540 (Inter,
  // text-lg): menu lines run 7.4–9.2 px/char, so 9.5 errs long; text-sm ≈ 7.5.
  // wrapSlack: a line breaks at a word, so it holds less than its full width.
  rowPadY: 16, lineH: 28, charW: 9.5, noteLineH: 20, noteCharW: 7.5, wrapSlack: 0.95,
  // Horizontal space a row's text loses: card border + p-2 (20) + row px-3 (24);
  // a done row also loses its tick (24 + gap 12).
  rowInsetX: 44, doneInsetX: 36,
  fallbackCols: 4,
});

/** Height one row costs (including its space-y gap), from its text length. */
export function rowPx(row, textW, d = BOARD_DEFAULTS) {
  if (!row || row.chars == null) return d.rowHeight;
  const w = Math.max(40, (textW - (row.done ? d.doneInsetX : 0)) * d.wrapSlack);
  const lines = Math.max(1, Math.ceil((row.chars * d.charW) / w));
  const noteLines = row.noteChars ? Math.ceil((row.noteChars * d.noteCharW) / w) : 0;
  const content = d.rowPadY + lines * d.lineH + noteLines * d.noteLineH;
  return Math.max(d.rowHeight - d.rowGap, content) + d.rowGap;
}

function rowHeightsOf(card, textW, d) {
  if (Array.isArray(card.rows)) return card.rows.map((r) => rowPx(r, textW, d));
  return Array.from({ length: Math.max(0, card.rowCount || 0) }, () => d.rowHeight);
}

/** How a card fits a box of `boxH` px: whole, or cut with a "+N more" row. */
function fitIn(heights, extraPx, boxH, d) {
  const base = d.chrome + (extraPx || 0) - d.rowGap;
  const total = heights.reduce((a, b) => a + b, 0);
  if (base + total <= boxH) return { fits: true, visibleRows: heights.length, moreCount: 0 };
  let used = base + d.rowHeight; // the "+N more" row itself
  let k = 0;
  while (k < heights.length && used + heights[k] <= boxH) { used += heights[k]; k += 1; }
  // A "+1 more" row costs what the row it hides would: show the row instead.
  if (heights.length - k <= 1) return { fits: false, visibleRows: heights.length, moreCount: 0 };
  return { fits: false, visibleRows: k, moreCount: heights.length - k };
}

export function computeBoardPages({ width, height, cards = [], ...opts } = {}) {
  const d = { ...BOARD_DEFAULTS, ...Object.fromEntries(Object.entries(opts).filter(([, v]) => v != null)) };
  const measured = width > 0 && height > 0;

  if (!measured) {
    // No layout yet (first paint, or jsdom): one page, every card whole. The
    // board re-runs this as soon as it has a size.
    const cols = d.fallbackCols;
    const page = cards.map((c, i) => ({
      id: c.id, col: i % cols, row: Math.floor(i / cols), span: 1,
      visibleRows: rowHeightsOf(c, 0, d).length, moreCount: 0,
    }));
    return { measured, cols, rows: Math.max(1, Math.ceil(cards.length / cols)), slotCapacityRows: null, pages: [page] };
  }

  const cols = Math.max(1, Math.floor((width + d.gap) / (d.minCardW + d.gap)));
  const rows = Math.max(1, Math.floor((height + d.gap) / (d.minCardH + d.gap)));
  const slotW = (width - d.gap * (cols - 1)) / cols;
  const slotH = (height - d.gap * (rows - 1)) / rows;
  const twoH = slotH * 2 + d.gap;
  const textW = slotW - d.rowInsetX;
  const slotCapacityRows = Math.max(0, Math.floor((slotH - d.chrome + d.rowGap) / d.rowHeight));

  const pages = [[]];
  let cursor = 0; // row-major cell index on the current page
  const cells = cols * rows;
  const newPage = () => { pages.push([]); cursor = 0; };

  for (const card of cards) {
    const heights = rowHeightsOf(card, textW, d);
    const one = fitIn(heights, card.extraPx, slotH, d);
    let span = 1; let fit = one;
    if (!one.fits && rows >= 2) { span = 2; fit = fitIn(heights, card.extraPx, twoH, d); }

    // Find the first cell at or after the cursor that can take this card; a span-2
    // needs a cell that is not on the last row. Cells under an earlier span-2 are
    // skipped. Nothing ever goes back before the cursor.
    const taken = new Set(pages[pages.length - 1].flatMap((p) => (p.span === 2 ? [p.row * cols + p.col, (p.row + 1) * cols + p.col] : [p.row * cols + p.col])));
    let at = cursor;
    while (at < cells && (taken.has(at) || (span === 2 && Math.floor(at / cols) === rows - 1))) at += 1;
    if (at >= cells) {
      newPage();
      at = 0; // a fresh page always takes it: row 0 exists and rows >= 2 for a span-2
    }
    const row = Math.floor(at / cols); const col = at % cols;
    pages[pages.length - 1].push({ id: card.id, col, row, span, visibleRows: fit.visibleRows, moreCount: fit.moreCount });
    cursor = at + 1;
  }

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
 * D-pad Right off the last column lands on the next page's first card covering
 * the same grid row (else its first card); Left off the first column lands on the
 * previous page's last-column card covering that row (else its last card).
 */
export function edgeTarget(page, dir, row) {
  if (!page?.length) return null;
  const onRow = page.filter((c) => c.row === row || (c.span === 2 && c.row + 1 === row));
  if (dir === 'right') {
    const hit = onRow.reduce((best, c) => (!best || c.col < best.col ? c : best), null);
    return (hit || page[0]).id;
  }
  const hit = onRow.reduce((best, c) => (!best || c.col > best.col ? c : best), null);
  return (hit || page[page.length - 1]).id;
}
