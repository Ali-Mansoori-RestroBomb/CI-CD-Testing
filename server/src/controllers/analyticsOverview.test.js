import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mem, Order, getOverview;
before(async () => {
  mem = await MongoMemoryServer.create();
  await mongoose.connect(mem.getUri());
  ({ default: Order } = await import('../models/Order.js'));
  await import('../models/Restaurant.js');
  ({ getOverview } = await import('./analytics.controller.js'));
});
after(async () => { await mongoose.disconnect(); await mem.stop(); });
beforeEach(async () => { await Order.deleteMany({}); });
function mockRes() { return { statusCode: 200, body: null, status(c){this.statusCode=c;return this;}, json(b){this.body=b;return this;} }; }

async function order(rid, total, iso, internal = false) {
  return Order.create({ restaurantId: rid, orderType: 'counter', total, createdAt: new Date(iso), items: [], status: 'served', ...(internal ? { internal: { isInternal: true } } : {}) });
}

describe('getOverview comparison + hourly', () => {
  it('returns comparison over the preceding same-length range, excluding internal', async () => {
    const rid = new mongoose.Types.ObjectId();
    await order(rid, 1000, '2026-07-02T10:00:00Z');           // current window
    await order(rid, 500, '2026-06-28T10:00:00Z');            // prior window (7-day span before)
    await order(rid, 9999, '2026-07-02T10:00:00Z', true);     // internal — excluded
    const req = { params: { restaurantId: String(rid) }, user: { restaurantId: String(rid), role: 'owner' }, query: { from: '2026-07-01', to: '2026-07-07' } };
    const res = mockRes();
    await getOverview(req, res, (e) => { if (e) throw e; });
    assert.equal(res.body.totalRevenue, 1000);          // internal excluded
    assert.ok(res.body.comparison, 'has comparison block');
    assert.equal(res.body.comparison.totalRevenue, 500); // prior window
  });

  it('returns hourly for a single-day range', async () => {
    const rid = new mongoose.Types.ObjectId();
    await order(rid, 300, '2026-07-05T13:00:00Z');
    await order(rid, 200, '2026-07-05T20:00:00Z');
    const req = { params: { restaurantId: String(rid) }, user: { restaurantId: String(rid), role: 'owner' }, query: { from: '2026-07-05', to: '2026-07-05' } };
    const res = mockRes();
    await getOverview(req, res, (e) => { if (e) throw e; });
    assert.ok(Array.isArray(res.body.hourly), 'has hourly array');
    const h13 = res.body.hourly.find((h) => h.hour === 13);
    assert.equal(h13?.revenue, 300);
  });
});
