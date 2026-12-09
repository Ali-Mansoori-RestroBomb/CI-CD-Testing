/**
 * voidRecomputeOffer.test.js
 *
 * Voiding or decrementing an item must RECOMPUTE the order's offer discount
 * against the remaining live items — not just cap the stale amount at the new
 * subtotal. Stale example: 50% offer on ₹1000 (discount 500), void a ₹500 item
 * → old behavior kept the full ₹500 discount → total ₹0.
 */
import { describe, test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import supertestP from 'supertest';

describe('void/decrement recomputes appliedOffer', () => {
  let mongoServer, app;
  let Restaurant, Order, Offer;

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());

    Restaurant = (await import('../models/Restaurant.js')).default;
    Order = (await import('../models/Order.js')).default;
    Offer = (await import('../models/Offer.js')).default;
    await import('../models/MenuItem.js');
    await Order.init();

    const { voidOrderItem, decrementOrderItem } = await import('./order.controller.js');

    app = express();
    app.use(express.json());
    const auth = (req, _res, next) => {
      req.user = {
        id: new mongoose.Types.ObjectId().toString(),
        name: 'Test Manager',
        role: 'manager',
        restaurantId: req.params.restaurantId,
      };
      req.app.set('io', null);
      next();
    };
    app.post('/r/:restaurantId/orders/:orderId/items/:itemId/void', auth, voidOrderItem);
    app.post('/r/:restaurantId/orders/:orderId/items/:itemId/decrement', auth, decrementOrderItem);
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    for (const coll of Object.values(mongoose.connection.collections)) {
      await coll.deleteMany({});
    }
  });

  async function seedRestaurant() {
    return Restaurant.create({
      name: 'Void Offer Cafe',
      slug: 'void-offer-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8),
      owner: {
        name: 'Owner',
        email: `owner-void-${Date.now()}@test.com`,
        phone: '9000000040',
        passwordHash: 'hash',
      },
      plan: { tier: 'growth', isActive: true },
      settings: { gstRatePercent: 0, printerType: 'none' },
    });
  }

  test('void one of two items with a 50% offer → discount halves (not total ₹0)', async () => {
    const restaurant = await seedRestaurant();
    const offer = await Offer.create({
      restaurantId: restaurant._id,
      label: 'Half off',
      type: 'percentage',
      value: 50,
      isActive: true,
      startAt: new Date(Date.now() - 1000),
      endAt: new Date(Date.now() + 86400000),
      usageCount: 1,
    });
    const order = await Order.create({
      restaurantId: restaurant._id,
      orderType: 'counter',
      tableType: 'counter',
      status: 'received',
      items: [
        { menuItemId: new mongoose.Types.ObjectId(), name: 'Thali A', price: 500, quantity: 1 },
        { menuItemId: new mongoose.Types.ObjectId(), name: 'Thali B', price: 500, quantity: 1 },
      ],
      subtotal: 1000,
      total: 500,
      appliedOffer: { offerId: offer._id, label: 'Half off', discountAmount: 500 },
      charges: [],
    });

    const res = await supertestP(app)
      .post(`/r/${restaurant._id}/orders/${order._id}/items/${order.items[1]._id}/void`)
      .send({ reason: 'cancelled' });

    assert.equal(res.status, 200, `expected 200, got ${res.status}: ${JSON.stringify(res.body)}`);
    const saved = await Order.findById(order._id).lean();
    assert.equal(saved.appliedOffer.discountAmount, 250, `offer must recompute to 250 (50% of 500), got ${saved.appliedOffer.discountAmount}`);
    assert.equal(saved.total, 250, `total should be 250 (500 − 250), got ${saved.total}`);
  });

  test('void a combo component → combo discount drops to 0', async () => {
    const restaurant = await seedRestaurant();
    const toastId = new mongoose.Types.ObjectId();
    const chaiId = new mongoose.Types.ObjectId();
    const offer = await Offer.create({
      restaurantId: restaurant._id,
      label: 'Toast + Chai @ 49',
      type: 'combo',
      comboItems: [
        { itemId: toastId, qty: 1, name: 'Toast' },
        { itemId: chaiId, qty: 1, name: 'Chai' },
      ],
      comboPrice: 49,
      isActive: true,
      startAt: new Date(Date.now() - 1000),
      endAt: new Date(Date.now() + 86400000),
      usageCount: 1,
    });
    const order = await Order.create({
      restaurantId: restaurant._id,
      orderType: 'counter',
      tableType: 'counter',
      status: 'received',
      items: [
        { menuItemId: toastId, name: 'Toast', price: 70, quantity: 1 },
        { menuItemId: chaiId, name: 'Chai', price: 15, quantity: 1 },
      ],
      subtotal: 85,
      total: 49,
      appliedOffer: { offerId: offer._id, label: 'Toast + Chai @ 49', discountAmount: 36 },
      charges: [],
    });

    const res = await supertestP(app)
      .post(`/r/${restaurant._id}/orders/${order._id}/items/${order.items[1]._id}/void`)
      .send({ reason: 'cancelled' });

    assert.equal(res.status, 200, `expected 200, got ${res.status}: ${JSON.stringify(res.body)}`);
    const saved = await Order.findById(order._id).lean();
    assert.equal(saved.appliedOffer.discountAmount, 0, `combo discount must drop to 0 when incomplete, got ${saved.appliedOffer.discountAmount}`);
    assert.equal(saved.total, 70, `total should be 70 (toast only, no discount), got ${saved.total}`);
  });

  test('decrement from 2 combo sets to 1 → discount drops from 72 to 36', async () => {
    const restaurant = await seedRestaurant();
    const toastId = new mongoose.Types.ObjectId();
    const chaiId = new mongoose.Types.ObjectId();
    const offer = await Offer.create({
      restaurantId: restaurant._id,
      label: 'Toast + Chai @ 49',
      type: 'combo',
      comboItems: [
        { itemId: toastId, qty: 1, name: 'Toast' },
        { itemId: chaiId, qty: 1, name: 'Chai' },
      ],
      comboPrice: 49,
      isActive: true,
      startAt: new Date(Date.now() - 1000),
      endAt: new Date(Date.now() + 86400000),
      usageCount: 1,
    });
    const order = await Order.create({
      restaurantId: restaurant._id,
      orderType: 'counter',
      tableType: 'counter',
      status: 'received',
      items: [
        { menuItemId: toastId, name: 'Toast', price: 70, quantity: 2 },
        { menuItemId: chaiId, name: 'Chai', price: 15, quantity: 2 },
      ],
      subtotal: 170,
      total: 98,
      appliedOffer: { offerId: offer._id, label: 'Toast + Chai @ 49', discountAmount: 72 },
      charges: [],
    });

    const res = await supertestP(app)
      .post(`/r/${restaurant._id}/orders/${order._id}/items/${order.items[0]._id}/decrement`)
      .send({});

    assert.equal(res.status, 200, `expected 200, got ${res.status}: ${JSON.stringify(res.body)}`);
    const saved = await Order.findById(order._id).lean();
    // 1 toast + 2 chai = only 1 complete set → 36
    assert.equal(saved.appliedOffer.discountAmount, 36, `discount must recompute to 36 (1 set), got ${saved.appliedOffer.discountAmount}`);
    assert.equal(saved.total, 64, `total should be 64 (70+30 − 36), got ${saved.total}`);
  });
});
