import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { zoneOf, splitByZone, emptyZoneSplit, ZONE_AC, ZONE_NON_AC, ZONE_UNZONED } from './zoneSplit.js';

const AC = new Set(['t-ac1', 't-ac2']);
const ALL = new Set(['t-ac1', 't-ac2', 't-open1', 't-open2']);

describe('zoneOf', () => {
  test('an AC table is AC', () => {
    assert.equal(zoneOf({ tableId: 't-ac1' }, AC, ALL), ZONE_AC);
  });

  test('a table that exists and is not flagged AC is Non-AC', () => {
    assert.equal(zoneOf({ tableId: 't-open1' }, AC, ALL), ZONE_NON_AC);
  });

  test('an order with no table is unzoned, NOT Non-AC', () => {
    // Counter/takeaway/delivery have no seating. Folding them into Non-AC would
    // inflate it and make the AC-vs-open comparison meaningless.
    assert.equal(zoneOf({ tableId: null }, AC, ALL), ZONE_UNZONED);
    assert.equal(zoneOf({}, AC, ALL), ZONE_UNZONED);
  });

  test('an unresolvable table (deleted) is unzoned, not silently Non-AC', () => {
    assert.equal(zoneOf({ tableId: 't-gone' }, AC, ALL), ZONE_UNZONED);
  });

  test('compares ids as strings, since tableId is an ObjectId', () => {
    assert.equal(zoneOf({ tableId: { toString: () => 't-ac1' } }, AC, ALL), ZONE_AC);
  });
});

describe('splitByZone', () => {
  test('always returns every zone key, even with no orders', () => {
    assert.deepEqual(splitByZone([], AC, ALL), emptyZoneSplit());
  });

  test('sums revenue and counts bills per zone', () => {
    const orders = [
      { _id: 1, tableId: 't-ac1', total: 500 },
      { _id: 2, tableId: 't-ac2', total: 300 },
      { _id: 3, tableId: 't-open1', total: 200 },
      { _id: 4, tableId: null, total: 100 },
    ];
    const out = splitByZone(orders, AC, ALL);
    assert.deepEqual(out[ZONE_AC], { orders: 2, revenue: 800, covers: 0 });
    assert.deepEqual(out[ZONE_NON_AC], { orders: 1, revenue: 200, covers: 0 });
    assert.deepEqual(out[ZONE_UNZONED], { orders: 1, revenue: 100, covers: 0 });
  });

  test('collapses dine-in rounds sharing a bill into ONE bill, but keeps all revenue', () => {
    // A table that ordered three times is one bill, not three — otherwise AC
    // would look busier than it is purely because those guests ordered in rounds.
    const orders = [
      { _id: 1, _billKey: 'b1', tableId: 't-ac1', total: 300 },
      { _id: 2, _billKey: 'b1', tableId: 't-ac1', total: 200 },
      { _id: 3, _billKey: 'b1', tableId: 't-ac1', total: 100 },
    ];
    const out = splitByZone(orders, AC, ALL);
    assert.equal(out[ZONE_AC].orders, 1);
    assert.equal(out[ZONE_AC].revenue, 600);
  });

  test('counts covers once per table session', () => {
    const covers = new Map([['s1', 4], ['s2', 2]]);
    const orders = [
      { _id: 1, _billKey: 'b1', tableId: 't-ac1', sessionId: 's1', total: 300 },
      { _id: 2, _billKey: 'b1', tableId: 't-ac1', sessionId: 's1', total: 200 },
      { _id: 3, _billKey: 'b2', tableId: 't-open1', sessionId: 's2', total: 150 },
    ];
    const out = splitByZone(orders, AC, ALL, covers);
    assert.equal(out[ZONE_AC].covers, 4, 'a 4-top ordering twice is still 4 covers');
    assert.equal(out[ZONE_NON_AC].covers, 2);
  });

  test('a session with no recorded party size contributes 0 covers, not NaN', () => {
    const orders = [{ _id: 1, tableId: 't-ac1', sessionId: 's9', total: 100 }];
    const out = splitByZone(orders, AC, ALL, new Map());
    assert.equal(out[ZONE_AC].covers, 0);
  });

  test('rounds money once at the end rather than per order', () => {
    const orders = [
      { _id: 1, tableId: 't-ac1', total: 10.1 },
      { _id: 2, tableId: 't-ac1', total: 20.2 },
      { _id: 3, tableId: 't-ac1', total: 0.7 },
    ];
    assert.equal(splitByZone(orders, AC, ALL)[ZONE_AC].revenue, 31);
  });

  test('tolerates missing totals', () => {
    const out = splitByZone([{ _id: 1, tableId: 't-ac1' }], AC, ALL);
    assert.equal(out[ZONE_AC].revenue, 0);
    assert.equal(out[ZONE_AC].orders, 1);
  });
});

describe('field-name guard', () => {
  test('reads sessionId — the field Order actually has', () => {
    // Order has `sessionId`, NOT `tableSessionId`. The first implementation read
    // the latter, so covers could never be counted no matter what was stored and
    // dine-in rounds fell back to counting per order.
    const covers = new Map([['s1', 4]]);
    const withRealField = splitByZone(
      [{ _id: 1, tableId: 't-ac1', sessionId: 's1', total: 100 }], AC, ALL, covers
    );
    assert.equal(withRealField[ZONE_AC].covers, 4);

    const withWrongField = splitByZone(
      [{ _id: 1, tableId: 't-ac1', tableSessionId: 's1', total: 100 }], AC, ALL, covers
    );
    assert.equal(withWrongField[ZONE_AC].covers, 0, 'a stray tableSessionId must NOT be honoured');
  });
});
