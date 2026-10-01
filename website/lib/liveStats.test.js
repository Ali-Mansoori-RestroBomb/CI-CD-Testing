import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseLiveStats, liveValue, LIVE_KEYS } from './liveStats.js';
import { readFileSync } from 'node:fs';

test('parseLiveStats keeps only well-formed counts', () => {
  assert.deepEqual(parseLiveStats({ ordersProcessed: 70012, billsGenerated: 65100, updatedAt: 'x' }),
    { ordersProcessed: 70012, billsGenerated: 65100 });
  assert.deepEqual(parseLiveStats({ ordersProcessed: 5, billsGenerated: 'lots' }), { ordersProcessed: 5 });
  for (const bad of [null, undefined, {}, { ordersProcessed: -1 }, { ordersProcessed: NaN }, { ordersProcessed: '70000' }]) {
    assert.equal(parseLiveStats(bad), null, JSON.stringify(bad));
  }
});

test('liveValue uses the live figure only for a stat that has a liveKey', () => {
  const orders = { value: 69800, liveKey: 'ordersProcessed' };
  const outlets = { value: 28 };
  const live = { ordersProcessed: 70012 };
  assert.equal(liveValue(orders, live), 70012);
  assert.equal(liveValue(orders, null), 69800, 'no live figure yet: the baked one');
  assert.equal(liveValue(orders, {}), 69800);
  assert.equal(liveValue(outlets, { outletsLive: 999 }), 28, 'outlets are never live');
});

// data/site.js imports JSON, which plain node cannot load, so read it as text.
test('orders and bills are wired live on the site; outlets are not', () => {
  const src = readFileSync(new URL('../data/site.js', import.meta.url), 'utf8');
  const line = (label) => src.split('\n').find((l) => l.includes(`label: '${label}'`)) || '';
  assert.match(line('orders processed'), /liveKey: 'ordersProcessed'/);
  assert.match(line('bills generated'), /liveKey: 'billsGenerated'/);
  assert.doesNotMatch(line('outlets live'), /liveKey/);
  for (const k of LIVE_KEYS) assert.ok(src.includes(`liveKey: '${k}'`));
});
