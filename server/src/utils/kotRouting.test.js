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

/**
 * Station membership by CATEGORY and by INDIVIDUAL DISH, additive with courses.
 *
 * A course is a blunt instrument on a real menu — most cafe items are course 5,
 * so a course-only station cannot tell a latte from a sandwich. These let an
 * owner say "the Coffee station makes the Hot Coffee and Cold Coffee categories,
 * plus this one milkshake" without touching the course numbers the rail uses.
 */
const MIXED = [
  { name: 'Coffee', courseOrders: [], categories: ['Hot Coffee', 'Cold Coffee'], menuItemIds: ['aaa111'] },
  { name: 'Food', courseOrders: [1, 2], categories: ['Sandwiches'], menuItemIds: [] },
  { name: 'Beverages', courseOrders: [5], categories: [], menuItemIds: [] },
];

describe('stationForItem — category and dish membership', () => {
  test('matches a dish the station names, whatever its course', () => {
    const it = { menuItemId: 'aaa111', category: 'Sandwiches', courseOrder: 1 };
    assert.equal(stationForItem(it, MIXED).name, 'Coffee');
  });

  test('matches on the item category', () => {
    const it = { menuItemId: 'zzz999', category: 'Cold Coffee', courseOrder: 5 };
    assert.equal(stationForItem(it, MIXED).name, 'Coffee');
  });

  test('a named dish beats a category', () => {
    // 'aaa111' is named by Coffee; its category belongs to Food. Most specific wins.
    const it = { menuItemId: 'aaa111', category: 'Sandwiches', courseOrder: 2 };
    assert.equal(stationForItem(it, MIXED).name, 'Coffee');
  });

  test('a category beats a course', () => {
    // Course 5 is Beverages', but the category is claimed by Coffee.
    const it = { menuItemId: 'zzz999', category: 'Hot Coffee', courseOrder: 5 };
    assert.equal(stationForItem(it, MIXED).name, 'Coffee');
  });

  test('falls through to the course when neither list claims the item', () => {
    const it = { menuItemId: 'zzz999', category: 'Chips', courseOrder: 5 };
    assert.equal(stationForItem(it, MIXED).name, 'Beverages');
  });

  test('compares dish ids as strings, so a Mongo ObjectId matches its hex', () => {
    // stations[].menuItemIds arrives from a lean() as ObjectId, the order line's
    // menuItemId likewise — but either side may already be a string. Comparing
    // them raw would silently never match, which is the whole bug class here.
    const station = [{ name: 'Bar', courseOrders: [], categories: [], menuItemIds: [{ toString: () => '507f1f77bcf86cd799439011' }] }];
    const it = { menuItemId: '507f1f77bcf86cd799439011', courseOrder: 1 };
    assert.equal(stationForItem(it, station).name, 'Bar');
  });

  test('a station with neither list routes by course exactly as it always did', () => {
    const legacy = [{ name: 'Tandoor', courseOrders: [1], chefCount: 2 }];
    assert.equal(stationForItem({ courseOrder: 1 }, legacy).name, 'Tandoor');
    assert.equal(stationForItem({ courseOrder: 2 }, legacy), null);
  });

  test('an item with no category is not claimed by a category station', () => {
    const it = { menuItemId: 'zzz999', courseOrder: 5 };
    assert.equal(stationForItem(it, MIXED).name, 'Beverages');
  });

  test('junk lists cannot break resolution', () => {
    const junk = [{ name: 'Odd', courseOrders: [1], categories: 'nope', menuItemIds: null }];
    assert.equal(stationForItem({ courseOrder: 1, category: 'nope' }, junk).name, 'Odd');
  });
});

describe('splitKotByPrinter — the fallback printer is per-area', () => {
  // Lines no station claimed print at the ordering area's own printer, so the
  // AC Hall counter gets its own leftovers instead of the main kitchen's roll.
  const STATIONS_KATH = [
    { name: 'Kitchen', courseOrders: [2, 3], printerKey: 'kot-kitchen' },
    { name: 'Farsan', courseOrders: [], categories: ['Farsan'], printerKey: 'kot-farsan' },
  ];
  const LINES = [
    { name: 'Sev Tameta', courseOrder: 2 },
    { name: 'Fafda', category: 'Farsan', courseOrder: 5 },
    { name: 'Bisleri', courseOrder: 5 },
  ];

  test('unclaimed lines go to the given fallback key', () => {
    const out = splitKotByPrinter(LINES, STATIONS_KATH, 'area-ac-hall-1');
    const byKey = Object.fromEntries(out.map((g) => [g.printerKey, g.items.map((i) => i.name)]));
    assert.deepEqual(byKey['area-ac-hall-1'], ['Bisleri']);
  });

  test('station lines are unaffected by the fallback key', () => {
    const out = splitKotByPrinter(LINES, STATIONS_KATH, 'area-ac-hall-1');
    const byKey = Object.fromEntries(out.map((g) => [g.printerKey, g.items.map((i) => i.name)]));
    assert.deepEqual(byKey['kot-kitchen'], ['Sev Tameta']);
    assert.deepEqual(byKey['kot-farsan'], ['Fafda']);
  });

  test('omitting the fallback key keeps today\'s `kot` exactly', () => {
    const out = splitKotByPrinter(LINES, STATIONS_KATH);
    assert.ok(out.some((g) => g.printerKey === DEFAULT_KOT_PRINTER));
  });

  test('a blank fallback key falls back to `kot` rather than addressing nothing', () => {
    const out = splitKotByPrinter(LINES, STATIONS_KATH, '  ');
    assert.ok(out.some((g) => g.printerKey === DEFAULT_KOT_PRINTER));
  });

  test('with no station routed at all, the single ticket uses the fallback key', () => {
    // An outlet with areas but no station printers still splits by area.
    const plain = STATIONS_KATH.map(({ printerKey, ...s }) => s);   // eslint-disable-line no-unused-vars
    const out = splitKotByPrinter(LINES, plain, 'area-ac-hall-1');
    assert.equal(out.length, 1);
    assert.equal(out[0].printerKey, 'area-ac-hall-1');
    assert.equal(out[0].items.length, 3);
  });

  test('an area fallback key that collides with a station\'s own printer key keeps that station\'s label', () => {
    // The area picker offers printerRoles() — every station key included — as
    // fallback options, so "AC Hall 1's leftovers print on the kitchen printer"
    // is ordinary configuration: the fallback key equals Kitchen's own printerKey.
    const out = splitKotByPrinter(LINES, STATIONS_KATH, 'kot-kitchen');
    const kitchenGroup = out.find((g) => g.printerKey === 'kot-kitchen');
    // Sev Tameta lands here because Kitchen claims it; Bisleri lands here only
    // because it's unclaimed and this is the fallback — both share the group...
    assert.deepEqual(kitchenGroup.items.map((i) => i.name), ['Sev Tameta', 'Bisleri']);
    // ...but the ticket header must still say Kitchen, not print blank.
    assert.equal(kitchenGroup.stationName, 'Kitchen');
  });
});
