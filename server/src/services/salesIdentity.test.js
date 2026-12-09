/**
 * The Sales summary has to add up:
 *
 *   netSales = itemSales − discounts + charges + gstCollected + roundOff + delivery
 *
 * It did not. `order.roundOff` was written once at punch and never refreshed when
 * the order was re-billed (settle, void, add-round, session resync), so a real day
 * at Benne Podi reported ₹4.80 of round-off against ₹7.05 actually applied — and
 * "item sales + GST + round-off" came out ₹2.25 short of net sales.
 */
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('sales summary identity', () => {
  let mongod, Restaurant, Order, TableSession, svc, resync;
  let rid, start, end, base;

  before(async () => {
    mongod = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongod.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    Order = (await import('../models/Order.js')).default;
    TableSession = (await import('../models/TableSession.js')).default;
    svc = await import('./salesReport.service.js');
    ({ resyncSessionOrderTotals: resync } = await import('./sessionTotals.service.js'));
    await Order.init();
  });

  after(async () => { await mongoose.disconnect(); await mongod.stop(); });

  beforeEach(async () => {
    await Promise.all([Restaurant.deleteMany({}), Order.deleteMany({}), TableSession.deleteMany({})]);
    const r = await Restaurant.create({
      name: 'Identity Cafe',
      owner: { name: 'O', email: `i${Math.random().toString(36).slice(2)}@x.c`, phone: '1', passwordHash: 'h' },
      segment: 'cafe',
      settings: { gstRatePercent: 5, timezone: 'Asia/Kolkata' },
    });
    rid = r._id;
    base = new Date('2026-07-05T06:00:00.000Z');
    start = new Date('2026-07-01T00:00:00.000Z');
    end = new Date('2026-07-31T00:00:00.000Z');
  });

  /** The whole point: every column has to reconcile to netSales. */
  async function assertIdentity(label) {
    const s = await svc.salesSummary(rid, start, end, 'Asia/Kolkata');
    const delivery = (await Order.find({ restaurantId: rid }).select('deliveryCharge status').lean())
      .filter((o) => o.status !== 'cancelled')
      .reduce((a, o) => a + (Number(o.deliveryCharge) || 0), 0);
    const rebuilt = Math.round(
      (s.itemSales - s.discounts + s.charges + s.gstCollected + s.roundOff + delivery) * 100,
    ) / 100;
    assert.equal(rebuilt, s.netSales, `${label}: itemSales−discounts+charges+GST+roundOff+delivery must equal netSales`);
    return s;
  }

  test('a counter bill whose tax lands on a half-rupee still reconciles', async () => {
    // 100 + 10 charge = 110 taxable → 5% = 5.50 → 115.50 → rounds to 116, roundOff +0.50
    await Order.create({
      restaurantId: rid, orderNumber: 'I-1', orderType: 'counter', status: 'served', paymentMethod: 'cash',
      subtotal: 100, charges: [{ name: 'Container', amount: 10 }], roundOff: 0.5, total: 116, createdAt: base,
      items: [{ name: 'A', quantity: 1, price: 100 }],
    });
    const s = await assertIdentity('counter');
    assert.equal(s.roundOff, 0.5);
  });

  test('a multi-round table reconciles after the session is re-billed', async () => {
    const sess = await TableSession.create({
      restaurantId: rid, tableId: new mongoose.Types.ObjectId(), status: 'open', endedAt: null,
    });
    // Three ₹95 rounds punched with per-round rounding (100 each) and stale roundOff.
    await Order.create([1, 2, 3].map((n) => ({
      restaurantId: rid, orderNumber: `I-R${n}`, orderType: 'dine_in', tableType: 'dine_in', tableNumber: 1,
      sessionId: sess._id, status: 'served', paymentMethod: 'cash',
      subtotal: 95, total: 100, roundOff: 0.25, createdAt: base,
      items: [{ name: 'B', quantity: 1, price: 95 }],
    })));

    await resync(rid, sess._id, 5);

    // 285 taxable → 5% = 14.25 → 299.25 → 299, so roundOff is −0.25 for the WHOLE bill
    const s = await assertIdentity('session');
    assert.equal(s.netSales, 299, 'the table is one bill, rounded once');
    assert.equal(s.roundOff, -0.25, 'one round-off for the bill, not one per round');
  });

  test('a discounted bill reconciles too', async () => {
    await Order.create({
      restaurantId: rid, orderNumber: 'I-2', orderType: 'counter', status: 'served', paymentMethod: 'cash',
      subtotal: 300, discountAmount: 100, manualDiscount: { discountType: 'fixed', value: 100, amount: 100 },
      roundOff: 0, total: 210, createdAt: base, items: [{ name: 'C', quantity: 1, price: 300 }],
    });
    await assertIdentity('discounted');
  });
});
