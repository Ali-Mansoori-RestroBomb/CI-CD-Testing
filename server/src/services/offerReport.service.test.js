import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mem, Offer, OfferRedemption, Order, buildOfferReport;
const at = (day, h = 6) => new Date(`2026-07-${String(day).padStart(2, '0')}T${String(h).padStart(2, '0')}:00:00.000Z`);

before(async () => {
  mem = await MongoMemoryServer.create();
  await mongoose.connect(mem.getUri());
  ({ default: Offer } = await import('../models/Offer.js'));
  ({ default: OfferRedemption } = await import('../models/OfferRedemption.js'));
  ({ default: Order } = await import('../models/Order.js'));
  ({ buildOfferReport } = await import('./offerReport.service.js'));
});
after(async () => { await mongoose.disconnect(); await mem.stop(); });
beforeEach(async () => { for (const c of Object.values(mongoose.connection.collections)) await c.deleteMany({}); });

describe('buildOfferReport', () => {
  it('aggregates redemptions, discount, revenue, return-per-rupee and lists unused offers', async () => {
    const rid = new mongoose.Types.ObjectId();
    const offA = await Offer.create({ restaurantId: rid, label: 'Combo50', code: 'C50', type: 'fixed', value: 50, isActive: true, startAt: at(1), endAt: at(28) });
    const offB = await Offer.create({ restaurantId: rid, label: 'Happy10', code: 'H10', type: 'percentage', value: 10, isActive: true, startAt: at(1), endAt: at(28) });
    await Offer.create({ restaurantId: rid, label: 'NeverUsed', type: 'fixed', value: 20, isActive: true, startAt: at(1), endAt: at(28) });

    const ord1 = await Order.create({ restaurantId: rid, orderNumber: 'O1', orderType: 'counter', total: 450, status: 'served', items: [{ name: 'X', quantity: 1, price: 500 }] });
    const ord2 = await Order.create({ restaurantId: rid, orderNumber: 'O2', orderType: 'counter', total: 270, status: 'served', items: [{ name: 'Y', quantity: 1, price: 300 }] });

    await OfferRedemption.create({ restaurantId: rid, offerId: offA._id, orderId: ord1._id, code: 'C50', label: 'Combo50', discountAmount: 50, source: 'counter', redeemedAt: at(10) });
    await OfferRedemption.create({ restaurantId: rid, offerId: offA._id, orderId: ord2._id, code: 'C50', label: 'Combo50', discountAmount: 50, source: 'counter', redeemedAt: at(11) });
    await OfferRedemption.create({ restaurantId: rid, offerId: offB._id, orderId: ord1._id, code: 'H10', label: 'Happy10', discountAmount: 30, source: 'counter', redeemedAt: at(12) });
    // out-of-window — excluded
    await OfferRedemption.create({ restaurantId: rid, offerId: offA._id, orderId: ord2._id, discountAmount: 999, source: 'counter', redeemedAt: at(25) });

    const out = await buildOfferReport(rid, at(9), at(13));

    assert.equal(out.rows.length, 2);
    assert.equal(out.rows[0].label, 'Combo50');
    assert.equal(out.rows[0].redemptions, 2);
    assert.equal(out.rows[0].discountGiven, 100);
    assert.equal(out.rows[0].revenue, 720);           // 450 + 270
    assert.equal(out.rows[0].returnPerRupee, 7.2);    // 720 / 100
    const happy = out.rows.find((r) => r.label === 'Happy10');
    assert.equal(happy.redemptions, 1);
    assert.equal(happy.returnPerRupee, 15);           // 450 / 30

    assert.equal(out.totals.redemptions, 3);
    assert.equal(out.totals.discountGiven, 130);
    assert.equal(out.totals.revenue, 1170);           // 720 + 450

    assert.deepEqual(out.unused.map((u) => u.label), ['NeverUsed']);
  });

  it('returnPerRupee is null when discount is zero, and empty window yields empty rows', async () => {
    const rid = new mongoose.Types.ObjectId();
    const off = await Offer.create({ restaurantId: rid, label: 'Freebie', type: 'fixed', value: 0, isActive: true, startAt: at(1), endAt: at(28) });
    const ord = await Order.create({ restaurantId: rid, orderNumber: 'O1', orderType: 'counter', total: 100, status: 'served', items: [{ name: 'X', quantity: 1, price: 100 }] });
    await OfferRedemption.create({ restaurantId: rid, offerId: off._id, orderId: ord._id, discountAmount: 0, source: 'counter', redeemedAt: at(10) });

    const out = await buildOfferReport(rid, at(9), at(13));
    assert.equal(out.rows[0].returnPerRupee, null);

    const empty = await buildOfferReport(new mongoose.Types.ObjectId(), at(1), at(2));
    assert.deepEqual(empty.rows, []);
    assert.deepEqual(empty.totals, { redemptions: 0, discountGiven: 0, revenue: 0 });
  });
});
