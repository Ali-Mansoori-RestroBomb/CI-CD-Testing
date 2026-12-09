import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeName, resolveItemNames, resolveOfferForBranch } from './chainOfferResolver.service.js';

const ITEMS = [
  { _id: 'a1', name: 'Masala Chai', price: 40 },
  { _id: 'a2', name: 'Veg Puff', price: 30 },
  { _id: 'a3', name: 'Filter Coffee', price: 50 },
];

const BASE = { label: 'X', startAt: '2026-08-12', endAt: '2026-08-19' };

test('normalizeName trims, collapses whitespace and lowercases', () => {
  assert.equal(normalizeName('  Masala   Chai '), 'masala chai');
  assert.equal(normalizeName('MASALA CHAI'), 'masala chai');
  assert.equal(normalizeName(undefined), '');
});

test('an exact name resolves to that branch id', () => {
  const r = resolveItemNames(['Masala Chai'], ITEMS);
  assert.deepEqual(r.matched, [{ name: 'Masala Chai', itemId: 'a1', price: 40 }]);
  assert.deepEqual(r.missing, []);
});

test('case and spacing differences still match', () => {
  const r = resolveItemNames(['  masala   CHAI '], ITEMS);
  assert.equal(r.matched.length, 1);
  assert.equal(r.matched[0].itemId, 'a1');
});

test('a name this branch does not carry is reported missing, not guessed', () => {
  const r = resolveItemNames(['Masala Chai', 'Samosa'], ITEMS);
  assert.equal(r.matched.length, 1);
  assert.deepEqual(r.missing, ['Samosa']);
});

test('a name matching two dishes is ambiguous, never a coin flip', () => {
  const dupes = [...ITEMS, { _id: 'a4', name: 'masala chai', price: 45 }];
  const r = resolveItemNames(['Masala Chai'], dupes);
  assert.deepEqual(r.matched, []);
  assert.deepEqual(r.ambiguous, ['Masala Chai']);
  assert.deepEqual(r.missing, []);
});

test('an empty menu misses everything and throws nothing', () => {
  const r = resolveItemNames(['Masala Chai'], []);
  assert.deepEqual(r.matched, []);
  assert.deepEqual(r.missing, ['Masala Chai']);
});

test('an empty name list resolves to nothing at all', () => {
  const r = resolveItemNames([], ITEMS);
  assert.deepEqual(r, { matched: [], missing: [], ambiguous: [] });
});

// ── resolveOfferForBranch ────────────────────────────────────────────────────

test('a chain-wide percentage offer needs no items and is never skipped', () => {
  const out = resolveOfferForBranch({ ...BASE, type: 'percentage', value: 10 }, ITEMS);
  assert.equal(out.skip, null);
  assert.equal(out.body.value, 10);
  assert.equal(out.body.itemIds, undefined);
});

test('an item-scoped offer publishes with what matched and reports the shortfall', () => {
  const out = resolveOfferForBranch(
    { ...BASE, type: 'percentage', value: 10, itemNames: ['Masala Chai', 'Samosa'] }, ITEMS);
  assert.equal(out.skip, null);
  assert.deepEqual(out.body.itemIds, ['a1']);
  assert.equal(out.matchedCount, 1);
  assert.equal(out.requestedCount, 2);
  assert.deepEqual(out.missing, ['Samosa']);
});

test('an item-scoped offer matching nothing is skipped, never published bare', () => {
  // Publishing with no itemIds would silently turn a two-dish discount into a
  // chain-wide one — the most expensive failure available here.
  const out = resolveOfferForBranch(
    { ...BASE, type: 'percentage', value: 10, itemNames: ['Samosa'] }, ITEMS);
  assert.equal(out.skip.reason, 'no-items-matched');
  assert.equal(out.body, null);
});

test('a combo missing one item skips the branch and names what was missing', () => {
  const out = resolveOfferForBranch({
    ...BASE, type: 'combo', comboPrice: 60,
    comboItems: [{ name: 'Masala Chai', qty: 1 }, { name: 'Samosa', qty: 1 }],
  }, ITEMS);
  assert.equal(out.skip.reason, 'combo-incomplete');
  assert.deepEqual(out.skip.missing, ['Samosa']);
  assert.equal(out.body, null);
});

test('a complete combo carries this branch ids and keeps each quantity', () => {
  const out = resolveOfferForBranch({
    ...BASE, type: 'combo', comboPrice: 60,
    comboItems: [{ name: 'Masala Chai', qty: 2 }, { name: 'Veg Puff', qty: 1 }],
  }, ITEMS);
  assert.equal(out.skip, null);
  assert.deepEqual(out.body.comboItems, [{ itemId: 'a1', qty: 2 }, { itemId: 'a2', qty: 1 }]);
  assert.equal(out.body.comboPrice, 60);
});

test('a price override publishes the dishes it found and reports the rest', () => {
  const out = resolveOfferForBranch({
    ...BASE, type: 'price_override',
    priceOverrides: [{ name: 'Masala Chai', newPrice: 25 }, { name: 'Samosa', newPrice: 15 }],
  }, ITEMS);
  assert.equal(out.skip, null);
  assert.deepEqual(out.body.priceOverrides, [{ itemId: 'a1', newPrice: 25 }]);
  assert.deepEqual(out.missing, ['Samosa']);
});

test('a price override matching nothing is skipped', () => {
  const out = resolveOfferForBranch({
    ...BASE, type: 'price_override', priceOverrides: [{ name: 'Samosa', newPrice: 15 }],
  }, ITEMS);
  assert.equal(out.skip.reason, 'no-items-matched');
});

test('ids supplied by the caller are ignored — names are the only input', () => {
  // The invariant the old type-block was protecting. An id from another branch
  // must never reach the body, whatever the caller sends.
  const out = resolveOfferForBranch({
    ...BASE, type: 'percentage', value: 10,
    itemNames: ['Masala Chai'],
    itemIds: ['SOMEONE-ELSES-ID'],
    comboItems: [{ itemId: 'SOMEONE-ELSES-ID', qty: 1 }],
  }, ITEMS);
  assert.deepEqual(out.body.itemIds, ['a1']);
  assert.equal(JSON.stringify(out.body).includes('SOMEONE-ELSES-ID'), false);
});

test('the scalar fields pass through untouched', () => {
  const out = resolveOfferForBranch({
    ...BASE, type: 'percentage', value: 10,
    minOrderAmount: 500, maxUses: 100, dailyWindow: { start: 960, end: 1080 }, days: [1, 5], code: 'X10',
  }, ITEMS);
  assert.equal(out.body.minOrderAmount, 500);
  assert.equal(out.body.maxUses, 100);
  assert.deepEqual(out.body.dailyWindow, { start: 960, end: 1080 });
  assert.deepEqual(out.body.days, [1, 5]);
  assert.equal(out.body.code, 'X10');
});
