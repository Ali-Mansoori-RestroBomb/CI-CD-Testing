import { describe, it, expect } from 'vitest';
import {
  initReviewState, reviewReducer, selectCommitBlockers, selectWarningCount, selectCategories, parsePriceInput,
} from '../menuExtraction/reviewReducer.js';

const row = (rowId, over = {}) => ({ rowId, include: true, category: 'Starters', name: rowId, price: 100,
  variants: [], isVeg: true, warnings: [], ...over });

describe('reviewReducer', () => {
  it('edit changes one field and marks dirty', () => {
    const s = reviewReducer(initReviewState([row('a'), row('b')]), { type: 'edit', rowId: 'a', field: 'name', value: 'Tikka' });
    expect(s.rows[0].name).toBe('Tikka');
    expect(s.rows[1].name).toBe('b');
    expect(s.dirty).toBe(true);
  });

  it('editing price to a number clears price_unreadable', () => {
    const s = reviewReducer(initReviewState([row('a', { price: null, warnings: ['price_unreadable', 'low_confidence'] })]),
      { type: 'edit', rowId: 'a', field: 'price', value: 250 });
    expect(s.rows[0].warnings).toEqual(['low_confidence']);
  });

  it('toggle flips include', () => {
    const s = reviewReducer(initReviewState([row('a')]), { type: 'toggle', rowId: 'a' });
    expect(s.rows[0].include).toBe(false);
  });

  it('renameCategory merges case-insensitively and clears uncategorised', () => {
    const s = reviewReducer(initReviewState([
      row('a', { category: 'STARTERS' }), row('b', { category: 'Uncategorised', warnings: ['uncategorised'] }), row('c', { category: 'Mains' }),
    ]), { type: 'renameCategory', from: 'starters', to: 'Starters' });
    expect(s.rows.map((r) => r.category)).toEqual(['Starters', 'Uncategorised', 'Mains']);
    const s2 = reviewReducer(s, { type: 'renameCategory', from: 'Uncategorised', to: 'Mains' });
    expect(s2.rows[1]).toMatchObject({ category: 'Mains', warnings: [] });
  });

  it('setUnknownVeg only touches rows with unknown veg', () => {
    const s = reviewReducer(initReviewState([row('a', { isVeg: null }), row('b', { isVeg: true })]),
      { type: 'setUnknownVeg', isVeg: false });
    expect(s.rows.map((r) => r.isVeg)).toEqual([false, true]);
  });

  it('load replaces rows and resets dirty', () => {
    const s = reviewReducer({ rows: [], dirty: true }, { type: 'load', rows: [row('z')] });
    expect(s).toEqual({ rows: [row('z')], dirty: false });
  });
});

describe('selectors', () => {
  it('commit blockers count included rows only; variants count as a price', () => {
    expect(selectCommitBlockers([
      row('a', { price: null }),
      row('b', { price: null, variants: [{ key: 'h', label: 'Half', price: 90 }] }),
      row('c', { isVeg: null }),
      row('d', { include: false, price: null, isVeg: null }),
    ])).toEqual({ noPrice: 1, vegUnknown: 1 });
  });

  it('warning count and category list', () => {
    const rows = [row('a', { warnings: ['low_confidence'] }), row('b', { category: 'Mains' }), row('c', { include: false, warnings: ['x'] })];
    expect(selectWarningCount(rows)).toBe(1);
    expect(selectCategories(rows)).toEqual(['Mains', 'Starters']);
  });

  it('parsePriceInput', () => {
    expect(parsePriceInput('₹ 1,250')).toBe(1250);
    expect(parsePriceInput('')).toBe(null);
    expect(parsePriceInput('0')).toBe(null);
    expect(parsePriceInput('abc')).toBe(null);
  });
});
