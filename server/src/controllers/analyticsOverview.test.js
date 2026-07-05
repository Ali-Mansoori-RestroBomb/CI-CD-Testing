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

  it('returns hourly (IST wall-clock) for a single-day range', async () => {
    const rid = new mongoose.Types.ObjectId();
    await order(rid, 300, '2026-07-05T07:30:00Z'); // 13:00 IST → hour 13
    await order(rid, 200, '2026-07-05T14:30:00Z'); // 20:00 IST → hour 20
    const req = { params: { restaurantId: String(rid) }, user: { restaurantId: String(rid), role: 'owner' }, query: { from: '2026-07-05', to: '2026-07-05' } };
    const res = mockRes();
    await getOverview(req, res, (e) => { if (e) throw e; });
    assert.ok(Array.isArray(res.body.hourly), 'has hourly array');
    assert.equal(res.body.hourly.find((h) => h.hour === 13)?.revenue, 300);
    assert.equal(res.body.hourly.find((h) => h.hour === 20)?.revenue, 200);
  });

  it('groups daily by the IST business day, not the UTC calendar day', async () => {
    const rid = new mongoose.Types.ObjectId();
    // 2026-07-05T20:00Z = 2026-07-06 01:30 IST → belongs to business day 2026-07-06
    await order(rid, 400, '2026-07-05T20:00:00Z');
    const req = { params: { restaurantId: String(rid) }, user: { restaurantId: String(rid), role: 'owner' }, query: { from: '2026-07-05', to: '2026-07-06' } };
    const res = mockRes();
    await getOverview(req, res, (e) => { if (e) throw e; });
    const dates = res.body.daily.map((d) => d.date);
    assert.ok(dates.includes('2026-07-06'), `expected IST day 2026-07-06 in ${JSON.stringify(dates)}`);
    assert.ok(!dates.includes('2026-07-05'), 'UTC day 2026-07-05 must NOT be the bucket');
  });
});
