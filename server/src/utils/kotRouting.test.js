import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { splitKotByPrinter, normaliseKotRouting, DEFAULT_KOT_PRINTER } from './kotRouting.js';

const items = [
  { name: 'Paneer Tikka', category: 'Starters' },
  { name: 'Gulab Jamun', category: 'Desserts' },
  { name: 'Seekh Kebab', category: 'Starters' },
  { name: 'Butter Naan', category: 'Breads' },
];

describe('splitKotByPrinter', () => {
  test('with NO routing configured, prints one ticket exactly as before', () => {
    // Every store that has not opted in must be completely unaffected.
    const out = splitKotByPrinter(items);
    assert.equal(out.length, 1);
    assert.equal(out[0].printerKey, DEFAULT_KOT_PRINTER);
    assert.equal(out[0].items.length, 4);
  });

  test('treats an all-blank routing map as no routing', () => {
    const out = splitKotByPrinter(items, { Starters: '', Desserts: null });
    assert.equal(out.length, 1);
    assert.equal(out[0].printerKey, DEFAULT_KOT_PRINTER);
  });

  test('sends each mapped category to its own printer', () => {
    const out = splitKotByPrinter(items, { Starters: 'kot-starters', Desserts: 'kot-dessert' });
    const byKey = Object.fromEntries(out.map((g) => [g.printerKey, g.items.map((i) => i.name)]));
    assert.deepEqual(byKey['kot-starters'], ['Paneer Tikka', 'Seekh Kebab']);
    assert.deepEqual(byKey['kot-dessert'], ['Gulab Jamun']);
  });

  test('an UNMAPPED category still reaches the default printer', () => {
    // A newly added category must never silently fail to reach the kitchen.
    const out = splitKotByPrinter(items, { Starters: 'kot-starters' });
    const def = out.find((g) => g.printerKey === DEFAULT_KOT_PRINTER);
    assert.ok(def, 'expected a default-printer group');
    assert.deepEqual(def.items.map((i) => i.name), ['Gulab Jamun', 'Butter Naan']);
  });

  test('items with no category at all go to the default printer', () => {
    const out = splitKotByPrinter([{ name: 'Mystery' }], { Starters: 'kot-starters' });
    assert.equal(out.length, 1);
    assert.equal(out[0].printerKey, DEFAULT_KOT_PRINTER);
  });

  test('prints the default ticket FIRST, then satellites alphabetically', () => {
    // The main kitchen ticket is what holds the order together.
    const out = splitKotByPrinter(items, { Starters: 'zz-starters', Desserts: 'aa-dessert' });
    assert.equal(out[0].printerKey, DEFAULT_KOT_PRINTER);
    assert.deepEqual(out.slice(1).map((g) => g.printerKey), ['aa-dessert', 'zz-starters']);
  });

  test('every item lands in exactly one group — none dropped, none duplicated', () => {
    const out = splitKotByPrinter(items, { Starters: 'a', Desserts: 'b', Breads: 'c' });
    const all = out.flatMap((g) => g.items.map((i) => i.name));
    assert.equal(all.length, items.length);
    assert.deepEqual([...all].sort(), items.map((i) => i.name).sort());
  });

  test('two categories may share one printer', () => {
    const out = splitKotByPrinter(items, { Starters: 'hot', Breads: 'hot' });
    const hot = out.find((g) => g.printerKey === 'hot');
    assert.deepEqual(hot.items.map((i) => i.name), ['Paneer Tikka', 'Seekh Kebab', 'Butter Naan']);
  });

  test('returns nothing for an empty order rather than an empty ticket', () => {
    assert.deepEqual(splitKotByPrinter([], { Starters: 'a' }), []);
    assert.deepEqual(splitKotByPrinter(undefined), []);
  });
});

describe('normaliseKotRouting', () => {
  test('trims and keeps valid pairs', () => {
    assert.deepEqual(normaliseKotRouting({ '  Starters ': ' kot-a ' }), { Starters: 'kot-a' });
  });

  test('drops entries with a blank printer — that is how you unassign', () => {
    assert.deepEqual(normaliseKotRouting({ Starters: '', Desserts: 'kot-b' }), { Desserts: 'kot-b' });
  });

  test('drops blank category names', () => {
    assert.deepEqual(normaliseKotRouting({ '   ': 'kot-a' }), {});
  });

  test('tolerates junk input', () => {
    assert.deepEqual(normaliseKotRouting(null), {});
    assert.deepEqual(normaliseKotRouting('nope'), {});
    assert.deepEqual(normaliseKotRouting([]), {});
  });

  test('caps the map so a malformed client cannot bloat the document', () => {
    const huge = Object.fromEntries(Array.from({ length: 500 }, (_, i) => [`c${i}`, 'k']));
    assert.ok(Object.keys(normaliseKotRouting(huge)).length <= 200);
  });
});
