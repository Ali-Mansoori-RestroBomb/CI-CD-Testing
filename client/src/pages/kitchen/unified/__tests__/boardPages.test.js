import { describe, it, expect } from 'vitest';
import { computeBoardPages, BOARD_DEFAULTS, MIN_SLOT_ROWS, newOnPages, edgeTarget, pageOf, rowPx } from '../boardPages.js';

// A 960×540 TV inside KdsDeviceLayout (3vw/3vh overscan): 902×507 for the board,
// minus the 48 px top row and its 8 px gap → an 902×451 grid region.
const TV = { width: 902, height: 451 };
const cards = (n, rowCount = 1) => Array.from({ length: n }, (_, i) => ({ id: `o${i + 1}`, rowCount }));
const ids = (page) => page.map((p) => p.id);

describe('computeBoardPages', () => {
  it('a 960×540 TV gets a 4×2 grid whose slots hold at least 3 item rows', () => {
    const r = computeBoardPages({ ...TV, cards: [] });
    expect([r.cols, r.rows]).toEqual([4, 2]);
    expect(r.slotCapacityRows).toBeGreaterThanOrEqual(3);
    expect(r.pages).toEqual([[]]);
  });

  it('8 orders → 1 page, row-major, oldest first', () => {
    const r = computeBoardPages({ ...TV, cards: cards(8, 2) });
    expect(r.pages).toHaveLength(1);
    expect(ids(r.pages[0])).toEqual(['o1', 'o2', 'o3', 'o4', 'o5', 'o6', 'o7', 'o8']);
    expect(r.pages[0][4]).toMatchObject({ id: 'o5', col: 0, row: 1, visibleRows: 2, moreCount: 0 });
  });

  it('11 orders → 2 pages, page 2 holds the newest', () => {
    const r = computeBoardPages({ ...TV, cards: cards(11) });
    expect(r.pages).toHaveLength(2);
    expect(ids(r.pages[1])).toEqual(['o9', 'o10', 'o11']);
    expect(r.pages[1][0]).toMatchObject({ col: 0, row: 0 });
  });

  it('every card takes exactly one slot, however long — 8 per page always', () => {
    const list = cards(9);
    list[1] = { id: 'o2', rowCount: 12 };
    const r = computeBoardPages({ ...TV, cards: list });
    expect(ids(r.pages[0])).toHaveLength(8);
    expect(r.pages[0].every((p) => p.span === undefined)).toBe(true);
  });

  it('a ticket longer than the slot shows the rows that fit and +N more', () => {
    const r = computeBoardPages({ ...TV, cards: [{ id: 'big', rowCount: 7 }] });
    const p = r.pages[0][0];
    expect(p.visibleRows + p.moreCount).toBe(7);
    expect(p.moreCount).toBeGreaterThanOrEqual(2);
    // visible rows + the "+N more" row + chrome fit the slot
    const d = BOARD_DEFAULTS;
    expect(d.chrome + (p.visibleRows + 1) * d.rowHeight - d.rowGap).toBeLessThanOrEqual(r.slotH);
  });

  it('a ticket that exactly fills the slot is shown whole (no +N more)', () => {
    const r = computeBoardPages({ ...TV, cards: [{ id: 'a', rowCount: 3 }] });
    expect(r.pages[0][0]).toMatchObject({ visibleRows: 3, moreCount: 0 });
  });

  it('never "+1 more": hiding one row behind a row of the same height is pointless', () => {
    const r = computeBoardPages({ ...TV, cards: [{ id: 'a', rowCount: r0(TV) + 1 }] });
    expect(r.pages[0][0].moreCount === 0 || r.pages[0][0].moreCount >= 2).toBe(true);
  });

  it('a course countdown (extraPx) costs rows', () => {
    const plain = computeBoardPages({ ...TV, cards: [{ id: 'a', rowCount: 3 }] }).pages[0][0];
    const waiting = computeBoardPages({ ...TV, cards: [{ id: 'a', rowCount: 3, extraPx: 44 }] }).pages[0][0];
    expect(plain.moreCount).toBe(0);
    expect(waiting.moreCount).toBeGreaterThan(0);
  });

  it('a tiny viewport → 1×1, one card per page', () => {
    const r = computeBoardPages({ width: 150, height: 120, cards: cards(2, 3) });
    expect([r.cols, r.rows]).toEqual([1, 1]);
    expect(r.pages).toHaveLength(2);
  });

  it('unmeasured (0×0) falls back to one page with every card whole', () => {
    const r = computeBoardPages({ width: 0, height: 0, cards: cards(11, 9) });
    expect(r.pages).toHaveLength(1);
    expect(r.measured).toBe(false);
    expect(r.pages[0].every((p) => p.moreCount === 0 && p.visibleRows === 9)).toBe(true);
  });

  it('every slot holds at least MIN_SLOT_ROWS item rows, at any size', () => {
    for (const [width, height] of [[902, 451], [1120, 748], [1712, 884], [335, 600], [680, 548]]) {
      expect(computeBoardPages({ width, height, cards: [] }).slotCapacityRows).toBeGreaterThanOrEqual(MIN_SLOT_ROWS);
    }
  });

  it('a big monitor gets more columns and rows; a phone gets one column', () => {
    expect(computeBoardPages({ width: 1800, height: 900, cards: [] })).toMatchObject({ cols: 8, rows: 4 });
    expect(computeBoardPages({ width: 360, height: 600, cards: [] }).cols).toBe(1);
  });

  it('a row with a note costs more (1–2 note lines), capped at 2 lines', () => {
    expect(rowPx({ noteChars: 0 }, 220)).toBe(BOARD_DEFAULTS.rowHeight);
    expect(rowPx({ noteChars: 10 }, 220)).toBeGreaterThan(BOARD_DEFAULTS.rowHeight);
    expect(rowPx({ noteChars: 40 }, 220)).toBeGreaterThan(rowPx({ noteChars: 10 }, 220));
    expect(rowPx({ noteChars: 400 }, 220)).toBe(rowPx({ noteChars: 60 }, 220));
  });

  it('an ALL-CAPS note that wraps in a 4-column slot is budgeted 2 lines (a clipped row is a hidden dish)', () => {
    const note = 'NO ONION, LESS SPICY, EXTRA CHEESE';
    const twoLines = 8 + 24 + 2 * 20 + BOARD_DEFAULTS.rowGap;
    expect(rowPx({ noteChars: note.length }, 274)).toBe(twoLines);
    expect(rowPx({ noteChars: 'no onion'.length }, 274)).toBe(8 + 24 + 20 + BOARD_DEFAULTS.rowGap);
  });

  it('three rows fit a TV slot, but not when two of them carry long notes', () => {
    const plain = computeBoardPages({ ...TV, cards: [{ id: 'a', rows: [{}, {}, {}] }] }).pages[0][0];
    const notes = computeBoardPages({ ...TV, cards: [{ id: 'a', rows: [{ noteChars: 60 }, { noteChars: 60 }, {}] }] }).pages[0][0];
    expect(plain.moreCount).toBe(0);
    expect(notes.moreCount).toBeGreaterThanOrEqual(2);
  });

  it('pageOf finds a card', () => {
    const r = computeBoardPages({ ...TV, cards: cards(11) });
    expect(pageOf(r.pages, 'o10')).toBe(1);
    expect(pageOf(r.pages, 'zz')).toBe(-1);
  });
});

function r0(size) { return computeBoardPages({ ...size, cards: [] }).slotCapacityRows; }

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
  // 3 cols × 2 rows: a b c / d e
  const page = [
    { id: 'a', col: 0, row: 0 }, { id: 'b', col: 1, row: 0 }, { id: 'c', col: 2, row: 0 },
    { id: 'd', col: 0, row: 1 }, { id: 'e', col: 1, row: 1 },
  ];
  it('Right onto the next page lands on the first card of the same row', () => {
    expect(edgeTarget(page, 'right', 1)).toBe('d');
    expect(edgeTarget(page, 'right', 0)).toBe('a');
  });
  it('Left onto the previous page lands on the last card of the same row', () => {
    expect(edgeTarget(page, 'left', 1)).toBe('e');
    expect(edgeTarget(page, 'left', 0)).toBe('c');
  });
  it('no card on that row → first card (right) / last card (left)', () => {
    const short = [{ id: 'a', col: 0, row: 0 }, { id: 'b', col: 1, row: 0 }];
    expect(edgeTarget(short, 'right', 1)).toBe('a');
    expect(edgeTarget(short, 'left', 1)).toBe('b');
    expect(edgeTarget([], 'left', 0)).toBeNull();
  });
});
