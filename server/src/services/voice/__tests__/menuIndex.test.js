import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildMenuIndex } from '../menuIndex.js';

const ITEMS = [
  { _id: 'a1', name: 'Cappuccino' },
  { _id: 'a2', name: 'Veg Pizza', priceVariants: [{ key: 'reg', label: 'Regular' }, { key: 'lg', label: 'Large' }] },
  { _id: 'a3', name: 'Masala Chai' },
  { _id: 'a4', name: 'Cold Coffee' },
];

test('exact match resolves with score 1', () => {
  const idx = buildMenuIndex(ITEMS);
  const r = idx.resolve('cappuccino');
  assert.equal(r.itemId, 'a1');
  assert.equal(r.score, 1);
});

test('case/space-insensitive exact match', () => {
  const idx = buildMenuIndex(ITEMS);
  assert.equal(idx.resolve('  VEG   pizza ').itemId, 'a2');
});

test('fuzzy match resolves a near-miss transcript', () => {
  const idx = buildMenuIndex(ITEMS);
  const r = idx.resolve('capuchino'); // one-letter STT error
  assert.equal(r.itemId, 'a1');
  assert.ok(r.score < 1 && r.score >= 0.7);
});

test('unresolvable phrase returns a miss', () => {
  const idx = buildMenuIndex(ITEMS);
  const r = idx.resolve('biryani');
  assert.equal(r.miss, true);
});

test('empty phrase returns a miss', () => {
  const idx = buildMenuIndex(ITEMS);
  assert.equal(idx.resolve('').miss, true);
});

test('connective filler is ignored ("saath mein ek …")', () => {
  const idx = buildMenuIndex(ITEMS);
  assert.equal(idx.resolve('saath mein masala chai').itemId, 'a3');
});

test('portion words retry with variantHint ("cold coffee half")', () => {
  const idx = buildMenuIndex(ITEMS);
  const r = idx.resolve('cold coffee half');
  assert.equal(r.itemId, 'a4');
  assert.equal(r.variantHint, 'half');
});

test('whole-name preference: "cappuccino" prefers Cappuccino over Iced Cappuccino', () => {
  const idx = buildMenuIndex([...ITEMS, { _id: 'a9', name: 'Iced Cappuccino' }]);
  const r = idx.resolve('cappuccino');
  assert.equal(r.itemId, 'a1');
  assert.equal(idx.resolve('iced cappuccino').itemId, 'a9');
});
