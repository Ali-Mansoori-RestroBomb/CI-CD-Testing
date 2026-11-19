import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isUnifiedKds, kdsSettings, unifiedKitchenOrders } from './kdsBoard.js';

const now = new Date('2026-10-07T10:00:00Z');
const mins = (m) => new Date(now.getTime() - m * 60000);

test('flag gate and defaults', () => {
  assert.equal(isUnifiedKds({ flags: { unifiedKds: true } }), true);
  assert.equal(isUnifiedKds({ flags: {} }), false);
  assert.deepEqual(kdsSettings({}), { readyClearMinutes: 3, batchSameItems: false, stationSplit: true, serveStep: false });
});

test('oldest first, regardless of input order (cards must not jump)', () => {
  const out = unifiedKitchenOrders([
    { _id: 'b', status: 'received', createdAt: mins(1), items: [] },
    { _id: 'a', status: 'preparing', createdAt: mins(5), items: [] },
  ], {}, now);
  assert.deepEqual(out.map((o) => o._id), ['a', 'b']);
});

test('ready orders past readyClearMinutes are dropped; kept with serveStep', () => {
  const orders = [
    { _id: 'fresh', status: 'ready', readyAt: mins(2), createdAt: mins(10), items: [] },
    { _id: 'stale', status: 'ready', readyAt: mins(4), createdAt: mins(12), items: [] },
    { _id: 'noReadyAt', status: 'ready', createdAt: mins(30), updatedAt: mins(30), items: [] },
  ];
  assert.deepEqual(unifiedKitchenOrders(orders, {}, now).map((o) => o._id), ['fresh']);
  const keep = unifiedKitchenOrders(orders, { settings: { kitchen: { kds: { serveStep: true } } } }, now);
  assert.equal(keep.length, 3);
});

test('only kitchen statuses come back', () => {
  const out = unifiedKitchenOrders([{ _id: 'x', status: 'out_for_delivery', createdAt: mins(1), items: [] }], {}, now);
  assert.equal(out.length, 0);
});

test('each line carries its station name', () => {
  const r = { settings: { kitchen: { stations: [{ name: 'Bar', courseOrders: [5] }] } } };
  const [o] = unifiedKitchenOrders([{ _id: 'a', status: 'received', createdAt: mins(1),
    items: [{ name: 'Chai', courseOrder: 5 }, { name: 'Dosa', courseOrder: 2 }] }], r, now);
  assert.deepEqual(o.items.map((i) => i.kdsStation), ['Bar', null]);
});

test('unifiedBoardStatusClause: ready orders past readyClearMinutes are excluded in the query; serveStep keeps all ready', async () => {
  const { unifiedBoardStatusClause } = await import('./kdsBoard.js');
  const now = new Date('2026-10-07T10:00:00Z');
  const r = { settings: { kitchen: { kds: { readyClearMinutes: 5 } } } };
  const c = unifiedBoardStatusClause(r, now);
  const cutoff = new Date('2026-10-07T09:55:00Z');
  assert.deepEqual(c.$or[0], { status: { $in: ['received', 'preparing'] } });
  assert.deepEqual(c.$or[1], { status: 'ready', readyAt: { $gt: cutoff } });
  assert.deepEqual(c.$or[2], { status: 'ready', readyAt: null, updatedAt: { $gt: cutoff } });
  const serve = unifiedBoardStatusClause({ settings: { kitchen: { kds: { serveStep: true } } } }, now);
  assert.deepEqual(serve, { status: { $in: ['received', 'preparing', 'ready'] } });
});
