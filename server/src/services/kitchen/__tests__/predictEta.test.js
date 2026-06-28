import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { baseCookSec, predictReadyAt, DEFAULT_ITEM_PREP_SEC, DEFAULT_PREP_CONCURRENCY } from '../predictEta.js';

const prepSecFor = (id) => ({ a: 120, b: 300, c: 60 }[id] ?? DEFAULT_ITEM_PREP_SEC);
const NOW = new Date('2026-06-28T12:00:00.000Z').getTime();

describe('baseCookSec', () => {
  it('sums within a station and takes the slowest station (parallel)', () => {
    // station X: a(120) + c(60) = 180 ; station Y: b(300) = 300 -> max 300
    const items = [
      { menuItemId: 'a', quantity: 1, stationName: 'X' },
      { menuItemId: 'c', quantity: 1, stationName: 'X' },
      { menuItemId: 'b', quantity: 1, stationName: 'Y' },
    ];
    assert.equal(baseCookSec(items, prepSecFor), 300);
  });
  it('multiplies by quantity', () => {
    assert.equal(baseCookSec([{ menuItemId: 'a', quantity: 3 }], prepSecFor), 360);
  });
  it('falls back to default when no usable items', () => {
    assert.equal(baseCookSec([], prepSecFor), DEFAULT_ITEM_PREP_SEC);
  });
  it('parallelizes many items in one station by concurrency (cafe case, not a raw sum)', () => {
    // five 'a' (120 each) in _default: sum 600, max 120; concurrency 2 -> max(120, 600/2)=300, not 600
    const items = Array.from({ length: 5 }, () => ({ menuItemId: 'a', quantity: 1 }));
    assert.equal(baseCookSec(items, prepSecFor), 300);
  });
  it('never predicts faster than the single slowest dish', () => {
    // b(300) + 4×c(60): sum 540, max 300; concurrency 2 -> max(300, 270)=300 (bounded by slowest)
    const items = [{ menuItemId: 'b', quantity: 1 }, ...Array.from({ length: 4 }, () => ({ menuItemId: 'c', quantity: 1 }))];
    assert.equal(baseCookSec(items, prepSecFor), 300);
  });
  it('accepts a concurrency override', () => {
    const items = Array.from({ length: 6 }, () => ({ menuItemId: 'a', quantity: 1 })); // sum 720, max 120
    assert.equal(baseCookSec(items, prepSecFor, 3), 240); // 720/3 = 240 > 120
  });
  it('exports a default concurrency of 2', () => {
    assert.equal(DEFAULT_PREP_CONCURRENCY, 2);
  });
});

describe('predictReadyAt', () => {
  it('anchors at preparingAt + base + queue', () => {
    const order = { preparingAt: new Date(NOW).toISOString(), items: [{ menuItemId: 'a', quantity: 1 }] };
    // base 120s, queueAhead 2 * 120 = 240s -> +360s
    const got = predictReadyAt({ order, prepSecFor, queueAhead: 2, now: NOW });
    assert.equal(got, NOW + 360 * 1000);
  });
  it('anchors at createdAt when not yet preparing', () => {
    const order = { createdAt: new Date(NOW).toISOString(), items: [{ menuItemId: 'c', quantity: 1 }] };
    const got = predictReadyAt({ order, prepSecFor, queueAhead: 0, now: NOW });
    assert.equal(got, NOW + 60 * 1000);
  });
});
