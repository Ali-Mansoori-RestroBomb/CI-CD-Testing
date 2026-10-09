import { describe, it, expect } from 'vitest';
import { computeBoardPages, rowPx, BOARD_DEFAULTS, newOnPages, edgeTarget } from '../boardPages.js';

// The 960×540 TV inside KdsDeviceLayout: 864×486 after 5vw/5vh, the board's own
// padding and the top row leave a 848×398 grid region (see the report / UnifiedBoard).
const TV = { width: 848, height: 398 };
const cards = (n, rowCount = 1) => Array.from({ length: n }, (_, i) => ({ id: `o${i + 1}`, rowCount }));
const ids = (page) => page.map((p) => p.id);

describe('computeBoardPages', () => {
  it('a 960×540 TV gets a 4×2 grid', () => {
    const r = computeBoardPages({ ...TV, cards: [] });
    expect([r.cols, r.rows]).toEqual([4, 2]);
    expect(r.pages).toEqual([[]]);
  });

  it('8 one-item orders → 1 page, row-major, oldest first', () => {
    const r = computeBoardPages({ ...TV, cards: cards(8) });
    expect(r.pages).toHaveLength(1);
    expect(ids(r.pages[0])).toEqual(['o1', 'o2', 'o3', 'o4', 'o5', 'o6', 'o7', 'o8']);
    expect(r.pages[0][4]).toMatchObject({ id: 'o5', col: 0, row: 1, span: 1, moreCount: 0 });
    expect(r.pages[0].every((p) => p.visibleRows === 1)).toBe(true);
  });

  it('11 orders → 2 pages, page 2 holds the newest', () => {
    const r = computeBoardPages({ ...TV, cards: cards(11) });
    expect(r.pages).toHaveLength(2);
    expect(ids(r.pages[1])).toEqual(['o9', 'o10', 'o11']);
    expect(r.pages[1][0]).toMatchObject({ col: 0, row: 0 });
  });

  it('a long ticket spans two slots and pushes the 8th card to page 2', () => {
    const list = cards(8);
    list[1] = { id: 'o2', rowCount: 3 };
    const r = computeBoardPages({ ...TV, cards: list });
    expect(r.pages[0][1]).toMatchObject({ id: 'o2', col: 1, row: 0, span: 2, visibleRows: 3, moreCount: 0 });
    // row 1: col 0 = o5, col 1 is o2's lower half, so o6, o7 take cols 2, 3
    expect(r.pages[0].slice(4).map((p) => [p.id, p.col, p.row])).toEqual([['o5', 0, 1], ['o6', 2, 1], ['o7', 3, 1]]);
    expect(ids(r.pages[1])).toEqual(['o8']);
  });

  it('a ticket longer than two slots shows its first rows and +N more', () => {
    const r = computeBoardPages({ ...TV, cards: [{ id: 'big', rowCount: 12 }] });
    const p = r.pages[0][0];
    expect(p.span).toBe(2);
    expect(p.visibleRows + p.moreCount).toBe(12);
    expect(p.moreCount).toBeGreaterThan(0);
    // visible rows + the "+N more" row fit two slots
    const d = BOARD_DEFAULTS;
    const slotH = (TV.height - d.gap) / 2;
    expect(d.chrome + (p.visibleRows + 1) * d.rowHeight - d.rowGap).toBeLessThanOrEqual(2 * slotH + d.gap);
  });

  it('a tiny viewport → 1×1, a long ticket is cut instead of spanning', () => {
    const r = computeBoardPages({ width: 150, height: 120, cards: [{ id: 'a', rowCount: 1 }, { id: 'b', rowCount: 5 }] });
    expect([r.cols, r.rows]).toEqual([1, 1]);
    expect(r.pages).toHaveLength(2);
    expect(r.pages[1][0]).toMatchObject({ id: 'b', span: 1 });
    expect(r.pages[1][0].moreCount).toBeGreaterThan(0);
  });

  it('a span-2 that would start on the last row moves to the next page', () => {
    const list = [...cards(4), { id: 'o5', rowCount: 1 }, { id: 'long', rowCount: 3 }];
    // 2 rows × 4 cols but only 3 cols, so the 6th item lands on the last row
    const r = computeBoardPages({ width: 3 * 208 - 8, height: TV.height, cards: list });
    expect(r.cols).toBe(3);
    // o1..o3 row 0, o4..o5 row 1 → 'long' would start at (2,1), the last row
    expect(ids(r.pages[0])).toEqual(['o1', 'o2', 'o3', 'o4', 'o5']);
    expect(r.pages[1][0]).toMatchObject({ id: 'long', col: 0, row: 0, span: 2 });
  });

  it('cards after a page break never fill holes on the earlier page (order holds)', () => {
    const list = [...cards(7), { id: 'long', rowCount: 3 }, { id: 'o9', rowCount: 1 }];
    const r = computeBoardPages({ ...TV, cards: list });
    expect(ids(r.pages[0])).toEqual(['o1', 'o2', 'o3', 'o4', 'o5', 'o6', 'o7']);
    expect(ids(r.pages[1])).toEqual(['long', 'o9']);
  });

  it('unmeasured (0×0) falls back to one page with every card whole', () => {
    const r = computeBoardPages({ width: 0, height: 0, cards: cards(11, 9) });
    expect(r.pages).toHaveLength(1);
    expect(r.measured).toBe(false);
    expect(r.pages[0].every((p) => p.span === 1 && p.moreCount === 0 && p.visibleRows === 9)).toBe(true);
  });

  it('a big monitor gets more columns and rows; a phone gets one column', () => {
    expect(computeBoardPages({ width: 1800, height: 900, cards: [] })).toMatchObject({ cols: 8, rows: 4 });
    expect(computeBoardPages({ width: 360, height: 600, cards: [] }).cols).toBe(1);
  });

  it('a long item name wraps and costs more height than a short one', () => {
    expect(rowPx({ chars: 40 }, 126)).toBeGreaterThan(rowPx({ chars: 8 }, 126));
    expect(rowPx({ chars: 8, noteChars: 30 }, 126)).toBeGreaterThan(rowPx({ chars: 8 }, 126));
    expect(rowPx({ chars: 8 }, 126)).toBe(BOARD_DEFAULTS.rowHeight);
  });

  it('a done row loses the width of its tick, so it wraps sooner', () => {
    expect(rowPx({ chars: 14, done: true }, 162)).toBeGreaterThan(rowPx({ chars: 14 }, 162));
  });

  it('measured rows: a one-item card whose name wraps twice spans two slots', () => {
    const r = computeBoardPages({ ...TV, cards: [{ id: 'a', rows: [{ chars: 60 }] }, { id: 'b', rows: [{ chars: 10 }] }] });
    expect(r.pages[0][0].span).toBe(2);
    expect(r.pages[0][1].span).toBe(1);
  });

  it('extraPx (a course countdown) counts against the slot', () => {
    const r = computeBoardPages({ ...TV, cards: [{ id: 'a', rowCount: 1, extraPx: 44 }] });
    expect(r.pages[0][0].span).toBe(2);
  });
});

describe('newOnPages', () => {
  const pages = [[{ id: 'a' }, { id: 'b' }], [{ id: 'c' }, { id: 'd' }], [{ id: 'e' }]];
  it('counts unseen orders on pages other than the current one', () => {
    expect(newOnPages(pages, new Set(['a', 'b', 'c']), 0)).toEqual([{ page: 1, count: 1 }, { page: 2, count: 1 }]);
  });
  it('the current page is never reported', () => {
    expect(newOnPages(pages, new Set(['a', 'b']), 1)).toEqual([{ page: 2, count: 1 }]);
  });
  it('nothing new → empty', () => {
    expect(newOnPages(pages, new Set(['a', 'b', 'c', 'd', 'e']), 0)).toEqual([]);
  });
});

describe('edgeTarget', () => {
  // 3 cols × 2 rows: a(0,0) b(1,0 span 2) c(2,0) d(0,1) e(2,1)
  const page = [
    { id: 'a', col: 0, row: 0, span: 1 }, { id: 'b', col: 1, row: 0, span: 2 }, { id: 'c', col: 2, row: 0, span: 1 },
    { id: 'd', col: 0, row: 1, span: 1 }, { id: 'e', col: 2, row: 1, span: 1 },
  ];
  it('Right onto the next page lands on the first card of the same row', () => {
    expect(edgeTarget(page, 'right', 1)).toBe('d');
    expect(edgeTarget(page, 'right', 0)).toBe('a');
  });
  it('Left onto the previous page lands on the last-column card of the same row', () => {
    expect(edgeTarget(page, 'left', 1)).toBe('e');
    expect(edgeTarget(page, 'left', 0)).toBe('c');
  });
  it('a span-2 card covers its lower row too', () => {
    expect(edgeTarget([{ id: 'x', col: 0, row: 0, span: 2 }], 'right', 1)).toBe('x');
  });
  it('no card on that row → first card (right) / last card (left)', () => {
    const short = [{ id: 'a', col: 0, row: 0, span: 1 }, { id: 'b', col: 1, row: 0, span: 1 }];
    expect(edgeTarget(short, 'right', 1)).toBe('a');
    expect(edgeTarget(short, 'left', 1)).toBe('b');
    expect(edgeTarget([], 'left', 0)).toBeNull();
  });
});
