// Every device on a store's dashboard polls today-summary every 30 s, and a cold
// run was measured at ~850 ms on prod. Identical requests inside 15 s now share
// one computed response.
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { businessDayKey } from '../utils/analyticsPeriod.js';

let mongoServer, Order, Restaurant, getTodaySummary, _clearSummaryCache;

describe('today-summary 15s micro-cache', () => {
  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Order = (await import('../models/Order.js')).default;
    Restaurant = (await import('../models/Restaurant.js')).default;
    ({ getTodaySummary, _clearSummaryCache } = await import('./todayReport.controller.js'));
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });
  beforeEach(async () => {
    await Promise.all([Order.deleteMany({}), Restaurant.deleteMany({})]);
    _clearSummaryCache();
  });

  function res() {
    return { code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
  }
  async function call(rid, query = { preset: 'today' }, role = 'owner') {
    const out = res();
    await getTodaySummary(
      { params: { restaurantId: String(rid) }, query, user: { restaurantId: String(rid), role } },
      out,
      (e) => { if (e) throw e; },
    );
    assert.equal(out.code, 200, JSON.stringify(out.body));
    return out.body;
  }
  async function paidOrder(rid, n, total) {
    const now = new Date();
    return Order.create({
      restaurantId: rid, orderNumber: `ORD-${n}`, orderType: 'counter', status: 'served',
      items: [{ name: 'Tea', quantity: 1, price: total }], subtotal: total, total,
      paymentMethod: 'cash', payment: { status: 'paid', paidAt: now }, createdAt: now,
    });
  }

  test('a repeat request inside 15s is served from cache, and _clearSummaryCache forces a recompute', async () => {
    const r = await Restaurant.create({
      name: 'Cache Cafe',
      owner: { name: 'O', email: `o${Math.random().toString(36).slice(2)}@x.com`, phone: '9999999999', passwordHash: 'h' },
    });
    await paidOrder(r._id, 1, 100);
    const first = await call(r._id);

    await paidOrder(r._id, 2, 50);
    const second = await call(r._id);
    assert.deepEqual(second, first, 'second call inside the TTL must return the cached body unchanged');

    _clearSummaryCache();
    const third = await call(r._id);
    assert.notDeepEqual(third.totals, first.totals, 'after clearing, the new order must be counted');
  });

  test('a different window is a different cache entry', async () => {
    const r = await Restaurant.create({
      name: 'Cache Cafe 2',
      owner: { name: 'O', email: `o${Math.random().toString(36).slice(2)}@x.com`, phone: '9999999998', passwordHash: 'h' },
    });
    const today = await call(r._id, { preset: 'today' });
    const yesterday = await call(r._id, { preset: 'yesterday' });
    assert.notEqual(today.meta.from, yesterday.meta.from);
  });

  test('?date=<today> and ?preset=today resolve to the same window but must not share a cache entry — meta differs', async () => {
    const r = await Restaurant.create({
      name: 'Cache Cafe 3',
      owner: { name: 'O', email: `o${Math.random().toString(36).slice(2)}@x.com`, phone: '9999999997', passwordHash: 'h' },
    });
    // Default restaurant (no settings.timezone / businessDayStart) resolves timezone
    // 'Asia/Kolkata' and offset 0, same as the controller — see resolveWindow/
    // businessDayOffsetMinutes.
    const todayYmd = businessDayKey(new Date(), 'Asia/Kolkata', 0);

    const byDate = await call(r._id, { date: todayYmd });
    assert.equal(byDate.meta.preset, null, 'sanity: ?date= resolves with no preset');
    assert.equal(byDate.meta.from, todayYmd);

    const byPreset = await call(r._id, { preset: 'today' });
    assert.equal(byPreset.meta.from, todayYmd, 'sanity: same window as the ?date= call');
    assert.equal(byPreset.meta.preset, 'today', 'a preset=today request must report meta.preset=today, not the earlier ?date= call\'s cached null');
    assert.equal(byPreset.meta.mode, 'day');
    assert.equal(byPreset.meta.label, 'Today');
  });

  test('the same window requested by two different roles gets each role its own roleView', async () => {
    const r = await Restaurant.create({
      name: 'Cache Cafe 4',
      owner: { name: 'O', email: `o${Math.random().toString(36).slice(2)}@x.com`, phone: '9999999996', passwordHash: 'h' },
    });
    const asOwner = await call(r._id, { preset: 'today' }, 'owner');
    assert.equal(asOwner.roleView, 'owner');

    const asManager = await call(r._id, { preset: 'today' }, 'manager');
    assert.equal(asManager.roleView, 'manager', 'a manager request must not be served the owner call\'s cached roleView');
  });
});
