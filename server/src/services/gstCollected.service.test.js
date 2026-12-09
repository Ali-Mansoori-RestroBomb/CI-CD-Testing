/**
 * GST collected is BILLED, not inferred.
 *
 * The old residual (total − taxable − roundOff − delivery) was wrong for dine-in:
 * a round's `total` is its proportional share of the whole session bill, not its
 * own subtotal minus its own discounts. A real round — subtotal ₹220, ₹71 offer,
 * total ₹182.81 — produced ₹33.81 of imaginary tax. These pin the billed method.
 */
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('sumGstCollected', () => {
  let mongod, Order, TableSession, sumGstCollected;
  let rid;

  before(async () => {
    mongod = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongod.getUri());
    Order = (await import('../models/Order.js')).default;
    TableSession = (await import('../models/TableSession.js')).default;
    ({ sumGstCollected } = await import('./gstCollected.service.js'));
    await Order.init();
  });

  after(async () => { await mongoose.disconnect(); await mongod.stop(); });

  beforeEach(async () => {
    await Promise.all([Order.deleteMany({}), TableSession.deleteMany({})]);
    rid = new mongoose.Types.ObjectId();
  });

  let seq = 0;
  const row = (over = {}) => ({
    restaurantId: rid, orderType: 'counter', tableType: 'counter',
    orderNumber: `G-${String(++seq).padStart(4, '0')}`,
    status: 'served', items: [{ name: 'X', quantity: 1, price: 100 }], subtotal: 100, total: 105,
    ...over,
  });

  test('an outlet with no rate collects no tax', async () => {
    const orders = [row()];
    assert.equal(await sumGstCollected(orders, 0), 0);
    assert.equal(await sumGstCollected(orders, undefined), 0);
  });

  test('one bill per standalone order', async () => {
    const orders = [row(), row({ items: [{ name: 'Y', quantity: 1, price: 300 }], subtotal: 300, total: 315 })];
    // 5% of 100 = 5, 5% of 300 = 15
    assert.equal(await sumGstCollected(orders, 5), 20);
  });

  test('a session is billed ONCE over all its rounds, not once per round', async () => {
    const s = await TableSession.create({ restaurantId: rid, tableId: new mongoose.Types.ObjectId(), status: 'open', endedAt: null });
    // Two ₹10 rounds: taxed separately that is 0.50 + 0.50 on two rounded bills;
    // taxed as one ₹20 bill it is exactly 1.00.
    const orders = [
      row({ sessionId: s._id, orderType: 'dine_in', tableType: 'dine_in', items: [{ name: 'A', quantity: 1, price: 10 }], subtotal: 10, total: 11 }),
      row({ sessionId: s._id, orderType: 'dine_in', tableType: 'dine_in', items: [{ name: 'B', quantity: 1, price: 10 }], subtotal: 10, total: 11 }),
    ];
    assert.equal(await sumGstCollected(orders, 5), 1);
  });

  test("a round's stored total cannot skew the figure — items are what get billed", async () => {
    const s = await TableSession.create({ restaurantId: rid, tableId: new mongoose.Types.ObjectId(), status: 'open', endedAt: null });
    // The distributed share that broke the old residual: subtotal 220, ₹71 offer,
    // total 182.81. Billed properly the tax is 5% of (220 − 71) = 7.45.
    const orders = [row({
      sessionId: s._id, orderType: 'dine_in', tableType: 'dine_in',
      items: [{ name: 'A', quantity: 1, price: 220 }], subtotal: 220, total: 182.81,
      appliedOffer: { discountAmount: 71 },
    })];
    assert.equal(await sumGstCollected(orders, 5), 7.45);
  });

  test('a session-level discount is applied once across the whole bill', async () => {
    const s = await TableSession.create({
      restaurantId: rid, tableId: new mongoose.Types.ObjectId(), status: 'open', endedAt: null,
      manualDiscount: { discountType: 'fixed', value: 100, amount: 100 },
    });
    const orders = [
      row({ sessionId: s._id, orderType: 'dine_in', items: [{ name: 'A', quantity: 1, price: 200 }], subtotal: 200, total: 210 }),
      row({ sessionId: s._id, orderType: 'dine_in', items: [{ name: 'B', quantity: 1, price: 200 }], subtotal: 200, total: 210 }),
    ];
    // 400 − 100 = 300 taxable → 5% = 15 (NOT 100 off each round)
    assert.equal(await sumGstCollected(orders, 5), 15);
  });

  test('cancelled and rejected rounds are not billed', async () => {
    const orders = [row(), row({ status: 'cancelled' }), row({ status: 'rejected' })];
    assert.equal(await sumGstCollected(orders, 5), 5);
  });

  test("a counter order's own manual discount reduces its tax", async () => {
    const orders = [row({
      items: [{ name: 'A', quantity: 1, price: 300 }], subtotal: 300, total: 210,
      manualDiscount: { discountType: 'fixed', value: 100, amount: 100 },
    })];
    assert.equal(await sumGstCollected(orders, 5), 10);
  });

  test('charges are taxed, and an empty set is zero', async () => {
    assert.equal(await sumGstCollected([], 5), 0);
    const orders = [row({ charges: [{ name: 'Container', amount: 10 }] })];
    assert.equal(await sumGstCollected(orders, 5), 5.5); // (100 + 10) × 5%
  });
});
