import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mem, Restaurant, Offer, OfferRedemption, Order, getOfferReport;
const at = (day, h = 6) => new Date(`2026-07-${String(day).padStart(2, '0')}T${String(h).padStart(2, '0')}:00:00.000Z`);
function mockRes() { return { statusCode: 200, body: null, status(c){this.statusCode=c;return this;}, json(b){this.body=b;return this;} }; }

before(async () => {
  mem = await MongoMemoryServer.create();
  await mongoose.connect(mem.getUri());
  ({ default: Restaurant } = await import('../models/Restaurant.js'));
  ({ default: Offer } = await import('../models/Offer.js'));
  ({ default: OfferRedemption } = await import('../models/OfferRedemption.js'));
  ({ default: Order } = await import('../models/Order.js'));
  ({ getOfferReport } = await import('./offerReport.controller.js'));
});
after(async () => { await mongoose.disconnect(); await mem.stop(); });
beforeEach(async () => { for (const c of Object.values(mongoose.connection.collections)) await c.deleteMany({}); });

describe('getOfferReport', () => {
  it('403s when caller is not the restaurant owner', async () => {
    const res = mockRes();
    await getOfferReport({ params: { restaurantId: String(new mongoose.Types.ObjectId()) }, user: { restaurantId: String(new mongoose.Types.ObjectId()) }, query: {} }, res, (e) => { if (e) throw e; });
    assert.equal(res.statusCode, 403);
  });

  it('returns rows + unused for the resolved window', async () => {
    const r = await Restaurant.create({ name: 'Cafe', owner: { name: 'O', email: 'o@x.c', phone: '1', passwordHash: 'h' }, segment: 'cafe' });
    const rid = r._id, ridStr = String(rid);
    const off = await Offer.create({ restaurantId: rid, label: 'Combo50', code: 'C50', type: 'fixed', value: 50, isActive: true, startAt: at(1), endAt: at(28) });
    await Offer.create({ restaurantId: rid, label: 'Unused', type: 'fixed', value: 10, isActive: true, startAt: at(1), endAt: at(28) });
    const ord = await Order.create({ restaurantId: rid, orderNumber: 'O1', orderType: 'counter', total: 450, status: 'served', items: [{ name: 'X', quantity: 1, price: 500 }] });
    await OfferRedemption.create({ restaurantId: rid, offerId: off._id, orderId: ord._id, discountAmount: 50, source: 'counter', redeemedAt: new Date() });

    const res = mockRes();
    await getOfferReport({ params: { restaurantId: ridStr }, user: { restaurantId: ridStr }, query: { preset: 'today' } }, res, (e) => { if (e) throw e; });
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.rows[0].label, 'Combo50');
    assert.equal(res.body.rows[0].redemptions, 1);
    assert.deepEqual(res.body.unused.map((u) => u.label), ['Unused']);
    assert.ok(res.body.range.from);
  });
});
