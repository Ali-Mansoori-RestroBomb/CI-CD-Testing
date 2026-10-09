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

  it('editVariant sets one variant price and leaves the others alone', () => {
    const variants = [{ key: 'half', label: 'Half', price: 150 }, { key: 'full', label: 'Full', price: 280 }];
    const s = reviewReducer(initReviewState([row('a', { price: null, variants, warnings: ['price_unreadable'] })]),
      { type: 'editVariant', rowId: 'a', index: 1, value: 300 });
    expect(s.rows[0].variants).toEqual([variants[0], { ...variants[1], price: 300 }]);
    expect(variants[1].price).toBe(280);
    expect(s.rows[0].warnings).toEqual([]);
    expect(s.dirty).toBe(true);
    const s2 = reviewReducer(s, { type: 'editVariant', rowId: 'a', index: 0, value: null });
    expect(s2.rows[0].variants.map((v) => v.price)).toEqual([null, 300]);
  });

  it('edit accepts description', () => {
    const s = reviewReducer(initReviewState([row('a')]), { type: 'edit', rowId: 'a', field: 'description', value: 'Smoky' });
    expect(s.rows[0].description).toBe('Smoky');
  });

  it('edit ignores fields that are not editable', () => {
    const start = initReviewState([row('a')]);
    expect(reviewReducer(start, { type: 'edit', rowId: 'a', field: 'matchId', value: 'x' })).toBe(start);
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
    ])).toEqual({ noPrice: 1, vegUnknown: 1, duplicate: 0 });
  });

  it('a priced row needs price > 0, or every variant priced > 0 with a key and label', () => {
    const v = (over = {}) => ({ key: 'half', label: 'Half', price: 100, ...over });
    const cases = [
      [{ price: 0 }, 1],
      [{ price: '' }, 1],
      [{ price: null, variants: [v({ price: null })] }, 1],
      [{ price: null, variants: [v(), v({ key: 'full', price: null })] }, 1],
      [{ price: null, variants: [v({ label: undefined })] }, 1],
      [{ price: null, variants: [v({ key: undefined })] }, 1],
      [{ price: 120 }, 0],
      [{ price: '120' }, 0],
      [{ price: null, variants: [v(), v({ key: 'full', label: 'Full', price: 180 })] }, 0],
    ];
    for (const [over, want] of cases) expect(selectCommitBlockers([row('a', over)]).noPrice).toBe(want);
  });

  it('duplicate counts included rows sharing a normalised category + name', () => {
    expect(selectCommitBlockers([
      row('a', { name: 'Tikka' }), row('b', { name: ' TIKKA ', category: 'starters' }),
      row('c', { name: 'Tikka', include: false }), row('d', { name: 'Tikka', category: 'Mains' }),
    ])).toEqual({ noPrice: 0, vegUnknown: 0, duplicate: 1 });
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
