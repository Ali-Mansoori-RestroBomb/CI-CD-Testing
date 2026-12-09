/**
 * Adjusting a line on a dine-in bill must not strip GST out of order.total.
 *
 * The handler used to call recomputeOrderMoneyFields, which is pre-GST by
 * definition, so voiding or editing one item dropped a ₹315 bill back to ₹300 —
 * the tax vanished from the Orders page and every revenue rollup the moment
 * anyone touched the bill.
 */
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import request from 'supertest';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('adjustBillItem — GST survives an item edit', () => {
  let mongoServer, app, Restaurant, Table, TableSession, Order;
  let restaurant, table, session, order;

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    Table = (await import('../models/Table.js')).default;
    TableSession = (await import('../models/TableSession.js')).default;
    Order = (await import('../models/Order.js')).default;
    const { patchBillItems } = await import('./table.controller.js');
    await Order.init();
    app = express();
    app.use(express.json());
    app.patch(
      '/test/:restaurantId/tables/:tableId/bill-items',
      (req, _res, next) => {
        req.user = { id: new mongoose.Types.ObjectId().toString(), role: 'owner', restaurantId: req.params.restaurantId };
        req.app.set('io', null);
        next();
      },
      patchBillItems,
    );
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await Promise.all([
      Restaurant.deleteMany({}), Table.deleteMany({}), TableSession.deleteMany({}), Order.deleteMany({}),
    ]);
    restaurant = await Restaurant.create({
      name: 'Adjust GST Cafe',
      slug: 'adjust-gst-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8),
      orderType: 'delivery',
      owner: { name: 'O', email: `o${Math.random().toString(36).slice(2)}@x.com`, phone: '0000000000', passwordHash: 'h' },
      plan: { tier: 'starter', isActive: true },
      settings: { gstRatePercent: 5, timezone: 'Asia/Kolkata' },
    });
    table = await Table.create({ restaurantId: restaurant._id, tableNumber: 1, tableType: 'dine_in', capacity: 4 });
    session = await TableSession.create({ restaurantId: restaurant._id, tableId: table._id, status: 'open', endedAt: null });
    order = await Order.create({
      restaurantId: restaurant._id,
      orderType: 'dine_in',
      tableType: 'dine_in',
      tableId: table._id,
      tableNumber: 1,
      sessionId: session._id,
      items: [
        { name: 'Americano', quantity: 1, price: 120 },
        { name: 'Cappuccino', quantity: 1, price: 180 },
      ],
      subtotal: 300,
      total: 315, // 300 + 5% GST, as the punch now stores it
      status: 'served',
    });
  });

  const adjust = (itemIndex, body) =>
    request(app)
      .patch(`/test/${restaurant._id}/tables/${table._id}/bill-items`)
      .send({ orderId: order._id.toString(), itemIndex, ...body });

  test('editing a quantity keeps GST in the total', async () => {
    const res = await adjust(0, { action: 'editQty', newQty: 2, reason: 'wrong_qty' });
    assert.equal(res.status, 200, JSON.stringify(res.body));

    const updated = await Order.findById(order._id).lean();
    // 2×120 + 180 = 420 → +5% = 441
    assert.equal(updated.subtotal, 420, 'subtotal is the pre-tax item total');
    assert.equal(updated.total, 441, 'total keeps GST after the edit');
  });

  test('voiding a line re-bills the remainder WITH GST', async () => {
    const res = await adjust(1, { action: 'void', reason: 'cancelled' }); // void the ₹180 Cappuccino
    assert.equal(res.status, 200, JSON.stringify(res.body));

    const updated = await Order.findById(order._id).lean();
    // 120 remaining → +5% = 126
    assert.equal(updated.subtotal, 120);
    assert.equal(updated.total, 126, 'voiding must not strip the tax back out');
  });

  test('a store with GST off is unaffected', async () => {
    await Restaurant.updateOne({ _id: restaurant._id }, { $set: { 'settings.gstRatePercent': 0 } });
    const res = await adjust(1, { action: 'void', reason: 'cancelled' });
    assert.equal(res.status, 200, JSON.stringify(res.body));

    const updated = await Order.findById(order._id).lean();
    assert.equal(updated.total, 120);
  });
});
