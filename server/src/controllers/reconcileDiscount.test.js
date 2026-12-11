/**
 * Orders page → open an order → Edit → enter a discount amount → Save.
 *
 * The panel posts `manualDiscount: { amount, reason }` — no discountType, no
 * value — so the bill math has to honour the pre-computed amount. Pinning the
 * whole round trip because the reported symptom is "the discount doesn't work".
 */
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import request from 'supertest';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('reconcile — manual discount from the Orders drawer', () => {
  let mongoServer, app, Restaurant, Order, TableSession, restaurant;

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    Order = (await import('../models/Order.js')).default;
    TableSession = (await import('../models/TableSession.js')).default;
    const { reconcileOrderController } = await import('./order.controller.js');
    await Order.init();
    app = express();
    app.use(express.json());
    app.post('/test/:restaurantId/orders/:orderId/reconcile', (req, _res, next) => {
      req.user = { id: new mongoose.Types.ObjectId().toString(), role: 'owner', restaurantId: req.params.restaurantId };
      req.app.set('io', null);
      next();
    }, reconcileOrderController);
  });

  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

  beforeEach(async () => {
    await Promise.all([Restaurant.deleteMany({}), Order.deleteMany({}), TableSession.deleteMany({})]);
    restaurant = await Restaurant.create({
      name: 'Discount Cafe',
      slug: 'disc-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8),
      orderType: 'delivery',
      owner: { name: 'O', email: `o${Math.random().toString(36).slice(2)}@x.com`, phone: '0000000000', passwordHash: 'h' },
      plan: { tier: 'starter', isActive: true },
      settings: { gstRatePercent: 5, timezone: 'Asia/Kolkata' },
    });
  });

  const mkOrder = (over = {}) => Order.create({
    restaurantId: restaurant._id,
    orderType: 'counter', tableType: 'counter',
    orderNumber: 'D-0001',
    items: [{ name: 'Coffee', quantity: 1, price: 300 }],
    subtotal: 300, total: 315, status: 'served',
    ...over,
  });

  const reconcile = (order, body) =>
    request(app)
      .post(`/test/${restaurant._id}/orders/${order._id}/reconcile`)
      .send({ items: order.items.map((i) => ({ _id: i._id.toString(), quantity: i.quantity })), ...body });

  test('a flat discount reduces the total (and is taxed on the reduced base)', async () => {
    const order = await mkOrder();
    const res = await reconcile(order, { manualDiscount: { amount: 100, reason: 'complimentary' } });
    assert.equal(res.status, 200, JSON.stringify(res.body));

    const updated = await Order.findById(order._id).lean();
    // taxable 300 − 100 = 200 → +5% = 210
    assert.equal(updated.total, 210, 'discount must come off the bill');
    assert.equal(updated.manualDiscount?.amount, 100, 'the discount is persisted on the order');
    // The Orders list, the drawer's discount row and its tax rows read THIS field.
    // Left at 0 the drawer shows no discount line and a nonsense round-off.
    assert.equal(updated.discountAmount, 100, 'discountAmount drives every display surface');
    assert.equal(updated.manualDiscount?.name, 'complimentary', 'the typed reason survives as the label');
  });

  test('clearing the discount puts the total back', async () => {
    const order = await mkOrder();
    await reconcile(order, { manualDiscount: { amount: 100 } });
    const withDisc = await Order.findById(order._id);
    const res = await request(app)
      .post(`/test/${restaurant._id}/orders/${order._id}/reconcile`)
      .send({ items: withDisc.items.map((i) => ({ _id: i._id.toString(), quantity: i.quantity })), manualDiscount: null });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const cleared = await Order.findById(order._id).lean();
    assert.equal(cleared.total, 315);
    assert.equal(cleared.discountAmount, 0, 'clearing the discount clears the display field too');
  });

  test('the same discount works on a dine-in round', async () => {
    const session = await TableSession.create({
      restaurantId: restaurant._id, tableId: new mongoose.Types.ObjectId(), status: 'open', endedAt: null,
    });
    const order = await mkOrder({
      orderType: 'dine_in', tableType: 'dine_in', tableNumber: 1, sessionId: session._id, orderNumber: 'D-0002',
    });
    const res = await reconcile(order, { manualDiscount: { amount: 100, reason: 'complaint' } });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const updated = await Order.findById(order._id).lean();
    assert.equal(updated.total, 210);
    assert.equal(updated.discountAmount, 100);
  });

  test('a percentage-shaped payload is still honoured by its amount', async () => {
    const order = await mkOrder({ orderNumber: 'D-0003' });
    const res = await reconcile(order, { manualDiscount: { amount: 30 } });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const updated = await Order.findById(order._id).lean();
    assert.equal(updated.discountAmount, 30);
    assert.equal(updated.total, 284, '270 taxable + 5% = 283.5 → 284');
  });
});
