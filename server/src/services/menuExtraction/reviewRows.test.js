import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { buildReviewRows, annotateMatches, rowToImportRow, commitBlockers, normKey } from './reviewRows.js';

const item = (ref, name, over = {}) => ({
  ref, category_name: 'Starters', name, description: null, price: 100, price_text: '100',
  is_veg: true, confidence: 0.9, source_page: 1, variants: [], warnings: [], ...over,
});
const done = (items) => ({ status: 'done', result: { items } });

describe('buildReviewRows', () => {
  test('rows carry file index, ref-based id and include=price present', () => {
    const rows = buildReviewRows([done([item('i1', 'Tikka'), item('i2', 'Soup', { price: null })])]);
    assert.deepEqual(rows.map((r) => [r.rowId, r.fileIndex, r.include]), [['0:i1', 0, true], ['0:i2', 0, false]]);
  });

  test('failed/queued files contribute nothing', () => {
    const rows = buildReviewRows([{ status: 'failed', result: null }, done([item('i1', 'Tikka')])]);
    assert.deepEqual(rows.map((r) => r.rowId), ['1:i1']);
  });

  test('same dish on two photos keeps the higher-confidence row', () => {
    const rows = buildReviewRows([
      done([item('a', 'Paneer Tikka', { confidence: 0.7 })]),
      done([item('b', 'paneer tikka', { category_name: 'STARTERS', confidence: 0.95 })]),
    ]);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].rowId, '1:b');
  });

  test('category casing unified to first seen', () => {
    const rows = buildReviewRows([done([item('a', 'A')]), done([item('b', 'B', { category_name: 'STARTERS' })])]);
    assert.deepEqual(rows.map((r) => r.category), ['Starters', 'Starters']);
  });

  test('skipFileIndexes and existingRows are respected', () => {
    const files = [done([item('a', 'A')]), done([item('b', 'B')])];
    const existing = [{ category: 'Starters', name: 'B' }];
    assert.deepEqual(buildReviewRows(files, { skipFileIndexes: [0], existingRows: existing }), []);
  });
});

describe('annotateMatches', () => {
  const catalog = [{ _id: 'm1', name: 'Paneer Tikka', category: 'Starters', price: 250 }];

  test('case-insensitive match marks update and adopts catalog spelling', () => {
    const [row] = annotateMatches([{ name: 'paneer tikka', category: 'STARTERS' }], catalog);
    assert.equal(row.match, 'update');
    assert.equal(row.matchId, 'm1');
    assert.equal(row.currentPrice, 250);
    assert.equal(row.category, 'Starters');
  });

  test('category-only match adopts spelling but stays new', () => {
    const [row] = annotateMatches([{ name: 'Naan', category: 'starters' }], catalog);
    assert.equal(row.match, 'new');
    assert.equal(row.matchId, null);
    assert.equal(row.category, 'Starters');
  });

  test('plain-priced row matching an item with size prices warns existing_variants_kept (once)', () => {
    const cat = [{ _id: 'm2', name: 'Dal', category: 'Mains', price: 150,
      priceVariants: [{ key: 'half', label: 'Half', price: 150 }, { key: 'full', label: 'Full', price: 280 }] }];
    const [row] = annotateMatches([{ name: 'Dal', category: 'Mains', price: 200, variants: [], warnings: ['low_confidence'] }], cat);
    assert.deepEqual(row.warnings, ['low_confidence', 'existing_variants_kept']);
    const [again] = annotateMatches([row], cat);
    assert.deepEqual(again.warnings, ['low_confidence', 'existing_variants_kept']);
    const [withVariants] = annotateMatches([{ name: 'Dal', category: 'Mains', price: null, warnings: [],
      variants: [{ key: 'half', label: 'Half', price: 160 }, { key: 'full', label: 'Full', price: 300 }] }], cat);
    assert.deepEqual(withVariants.warnings, []);
    const [plainItem] = annotateMatches([{ name: 'Paneer Tikka', category: 'Starters', price: 1, variants: [], warnings: [] }], catalog);
    assert.deepEqual(plainItem.warnings, []);
  });
});

describe('rowToImportRow / commitBlockers', () => {
  test('maps variants and veg', () => {
    const r = rowToImportRow({ name: 'Dal', category: 'Mains', price: 180, description: null, isVeg: false,
      variants: [{ key: 'half', label: 'Half', price: 180 }, { key: 'full', label: 'Full', price: 320 }] });
    assert.deepEqual(r, { name: 'Dal', category: 'Mains', price: '180', description: '', isveg: 'no',
      priceVariants: [{ key: 'half', label: 'Half', price: 180 }, { key: 'full', label: 'Full', price: 320 }] });
  });

  test('blockers count only included rows', () => {
    const rows = [
      { include: true, price: null, variants: [], isVeg: true, category: 'C', name: 'A' },
      { include: true, price: 10, variants: [], isVeg: null, category: 'C', name: 'B' },
      { include: false, price: null, variants: [], isVeg: null, category: 'C', name: 'A' },
    ];
    assert.deepEqual(commitBlockers(rows), { noPrice: 1, vegUnknown: 1, duplicate: 0 });
  });

  test('variant rows take their price from the first variant, never the stale price box', () => {
    const r = rowToImportRow({ name: 'Dal', category: 'Mains', price: 999, isVeg: true,
      variants: [{ key: 'half', label: 'Half', price: 150 }, { key: 'full', label: 'Full', price: 280 }] });
    assert.equal(r.price, '150');
    assert.deepEqual(r.priceVariants.map((v) => v.price), [150, 280]);
  });

  test('a priced row needs price > 0, or every variant priced > 0 with a key and label', () => {
    const v = (over = {}) => ({ key: 'half', label: 'Half', price: 100, ...over });
    const row = (over) => ({ include: true, isVeg: true, name: `n${Math.random()}`, category: 'C', price: null, variants: [], ...over });
    const cases = [
      [row({ price: 0 }), 1],
      [row({ price: '' }), 1],
      [row({ price: null, variants: [v({ price: null })] }), 1],
      [row({ price: null, variants: [v(), v({ key: 'full', price: null })] }), 1],
      [row({ price: null, variants: [v({ label: undefined })] }), 1],
      [row({ price: null, variants: [v({ key: undefined })] }), 1],
      [row({ price: 120 }), 0],
      [row({ price: '120' }), 0],
      [row({ price: null, variants: [v(), v({ key: 'full', label: 'Full', price: 180 })] }), 0],
    ];
    for (const [r, want] of cases) assert.equal(commitBlockers([r]).noPrice, want, JSON.stringify(r));
  });

  test('two included rows with the same normalised category + name are a duplicate blocker', () => {
    const rows = [
      { include: true, price: 10, variants: [], isVeg: true, category: 'Starters', name: 'Tikka' },
      { include: true, price: 12, variants: [], isVeg: true, category: ' STARTERS', name: 'tikka ' },
      { include: false, price: 12, variants: [], isVeg: true, category: 'Starters', name: 'Tikka' },
      { include: true, price: 12, variants: [], isVeg: true, category: 'Mains', name: 'Tikka' },
    ];
    assert.deepEqual(commitBlockers(rows), { noPrice: 0, vegUnknown: 0, duplicate: 1 });
  });

  test('normKey', () => {
    assert.equal(normKey('  Paneer   TIKKA '), 'paneer tikka');
  });
});
