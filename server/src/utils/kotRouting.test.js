import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { splitKotByPrinter, stationForItem, DEFAULT_KOT_PRINTER } from './kotRouting.js';

/** Mirrors the "Indian Fine Dining" preset the Kitchen Stations UI ships. */
const STATIONS = [
  { name: 'Tandoor', courseOrders: [1], chefCount: 2, printerKey: 'kot-tandoor' },
  { name: 'Main Course', courseOrders: [2, 3], chefCount: 3, printerKey: 'kot-main' },
  { name: 'Desserts', courseOrders: [4], chefCount: 1, printerKey: 'kot-dessert' },
  { name: 'Beverages', courseOrders: [5], chefCount: 1 },   // deliberately no printer
];

const items = [
  { name: 'Paneer Tikka', courseOrder: 1 },
  { name: 'Dal Makhani', courseOrder: 2 },
  { name: 'Butter Naan', courseOrder: 3 },
  { name: 'Gulab Jamun', courseOrder: 4 },
  { name: 'Masala Chai', courseOrder: 5 },
];

describe('stationForItem', () => {
  test('matches on the item course', () => {
    assert.equal(stationForItem({ courseOrder: 1 }, STATIONS).name, 'Tandoor');
    assert.equal(stationForItem({ courseOrder: 4 }, STATIONS).name, 'Desserts');
  });

  test('an explicit stationName on the item WINS over its course', () => {
    // Same precedence the KDS uses in waveProgress.js.
    const it = { courseOrder: 1, stationName: 'Desserts' };
    assert.equal(stationForItem(it, STATIONS).name, 'Desserts');
  });

  test('an unknown stationName falls back to the course', () => {
    const it = { courseOrder: 1, stationName: 'Nonexistent' };
    assert.equal(stationForItem(it, STATIONS).name, 'Tandoor');
  });

  test('returns null when nothing matches', () => {
    assert.equal(stationForItem({ courseOrder: 9 }, STATIONS), null);
    assert.equal(stationForItem({}, STATIONS), null);
    assert.equal(stationForItem({ courseOrder: 1 }, []), null);
  });
});

describe('splitKotByPrinter', () => {
  test('with NO station given a printer, prints one ticket exactly as before', () => {
    const plain = STATIONS.map(({ printerKey, ...s }) => s);   // eslint-disable-line no-unused-vars
    const out = splitKotByPrinter(items, plain);
    assert.equal(out.length, 1);
    assert.equal(out[0].printerKey, DEFAULT_KOT_PRINTER);
    assert.equal(out[0].items.length, 5);
  });

  test('with no stations configured at all, prints one ticket', () => {
    const out = splitKotByPrinter(items, []);
    assert.equal(out.length, 1);
    assert.equal(out[0].printerKey, DEFAULT_KOT_PRINTER);
  });

  test('sends each station its own lines', () => {
    const out = splitKotByPrinter(items, STATIONS);
    const byKey = Object.fromEntries(out.map((g) => [g.printerKey, g.items.map((i) => i.name)]));
    assert.deepEqual(byKey['kot-tandoor'], ['Paneer Tikka']);
    assert.deepEqual(byKey['kot-dessert'], ['Gulab Jamun']);
  });

  test('CLUBS the courses a station covers onto one ticket', () => {
    // "Main Course" handles courses 2 and 3, so Dal and Naan print together —
    // this is the clubbing, and it needs no extra mapping.
    const out = splitKotByPrinter(items, STATIONS);
    const main = out.find((g) => g.printerKey === 'kot-main');
    assert.deepEqual(main.items.map((i) => i.name), ['Dal Makhani', 'Butter Naan']);
  });

  test('a station with NO printer falls back to the default ticket', () => {
    const out = splitKotByPrinter(items, STATIONS);
    const def = out.find((g) => g.printerKey === DEFAULT_KOT_PRINTER);
    assert.deepEqual(def.items.map((i) => i.name), ['Masala Chai']);
  });

  test('an item matching NO station still reaches the kitchen', () => {
    // A dish must never vanish because nobody assigned its course.
    const out = splitKotByPrinter([{ name: 'Mystery', courseOrder: 9 }], STATIONS);
    assert.equal(out[0].printerKey, DEFAULT_KOT_PRINTER);
    assert.equal(out[0].items[0].name, 'Mystery');
  });

  test('labels each ticket with its station, so the chef knows whose it is', () => {
    const out = splitKotByPrinter(items, STATIONS);
    assert.equal(out.find((g) => g.printerKey === 'kot-tandoor').stationName, 'Tandoor');
    assert.equal(out.find((g) => g.printerKey === DEFAULT_KOT_PRINTER).stationName, null);
  });

  test('prints the default ticket FIRST, then stations alphabetically', () => {
    const out = splitKotByPrinter(items, STATIONS);
    assert.equal(out[0].printerKey, DEFAULT_KOT_PRINTER);
    assert.deepEqual(out.slice(1).map((g) => g.printerKey), ['kot-dessert', 'kot-main', 'kot-tandoor']);
  });

  test('every item lands in exactly one group — none dropped, none duplicated', () => {
    const out = splitKotByPrinter(items, STATIONS);
    const all = out.flatMap((g) => g.items.map((i) => i.name));
    assert.equal(all.length, items.length);
    assert.deepEqual([...all].sort(), items.map((i) => i.name).sort());
  });

  test('two stations may share one printer', () => {
    const shared = [
      { name: 'Tandoor', courseOrders: [1], printerKey: 'hot' },
      { name: 'Main Course', courseOrders: [2, 3], printerKey: 'hot' },
    ];
    const out = splitKotByPrinter(items, shared);
    const hot = out.find((g) => g.printerKey === 'hot');
    assert.deepEqual(hot.items.map((i) => i.name), ['Paneer Tikka', 'Dal Makhani', 'Butter Naan']);
  });

  test('returns nothing for an empty order rather than a blank ticket', () => {
    assert.deepEqual(splitKotByPrinter([], STATIONS), []);
    assert.deepEqual(splitKotByPrinter(undefined, STATIONS), []);
  });
});
