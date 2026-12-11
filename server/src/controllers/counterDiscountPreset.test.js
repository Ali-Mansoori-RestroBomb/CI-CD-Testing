/**
 * counterDiscountPreset.test.js
 *
 * Preset discounts (Restaurant.settings.discounts) are stored with
 * `type ∈ {'flat','percent'}` and the client forwards them raw. The counter
 * endpoints (pay-&-punch createManualOrder + settleCounterOrder) must
 * normalize those aliases to the ManualDiscountSchema vocabulary
 * ('fixed'/'percentage') — otherwise the discount silently applies ₹0
 * (or the save fails schema enum validation) while the cashier's screen
 * showed a discounted total.
 *
 * Also: percentage discounts must honor `maxAmount` ("10% up to ₹20").
 */
import { describe, test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import supertestP from 'supertest';

describe('counter discount presets (flat/percent normalization + maxAmount)', () => {
  let mongoServer, app;
  let Restaurant, Order;

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());

    Restaurant = (await import('../models/Restaurant.js')).default;
    Order = (await import('../models/Order.js')).default;
    await import('../models/Offer.js');
    const MenuItem = (await import('../models/MenuItem.js')).default;
    await Order.init();
    await MenuItem.init();

    const { createManualOrder, settleCounterOrder } = await import('./order.controller.js');

    app = express();
    app.use(express.json());
    const auth = (req, _res, next) => {
      req.user = {
        id: new mongoose.Types.ObjectId().toString(),
        name: 'Test Cashier',
        role: 'cashier',
        restaurantId: req.params.restaurantId,
      };
      req.app.set('io', null);
      next();
    };
    app.post('/manual/:restaurantId/orders', auth, createManualOrder);
    app.post('/settle/:restaurantId/orders/:orderId/settle', auth, settleCounterOrder);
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
      name: 'Preset Cafe',
      slug: 'preset-cafe-' + Date.now(),
      owner: {
        name: 'Owner',
        email: `owner-preset-${Date.now()}@test.com`,
        phone: '9000000030',
        passwordHash: 'hash',
      },
      plan: { tier: 'growth', isActive: true },
      settings: { gstRatePercent: 0, printerType: 'none' },
    });
  }

  async function seedCounterOrder(restaurantId) {
    return Order.create({
      restaurantId,
      orderType: 'counter',
      tableType: 'counter',
      status: 'received',
      items: [{ name: 'Burger', price: 200, quantity: 2, originalPrice: 200 }],
      subtotal: 400,
      total: 400,
      charges: [],
    });
  }

  test("settleCounterOrder with preset {type:'percent', value:10}: ₹40 off ₹400", async () => {
    const restaurant = await seedRestaurant();
    const order = await seedCounterOrder(restaurant._id);

    const res = await supertestP(app)
      .post(`/settle/${restaurant._id}/orders/${order._id}/settle`)
      .send({
        paymentMethod: 'cash',
        manualDiscount: { name: '10% off', type: 'percent', value: 10 },
      });

    assert.equal(res.status, 200, `expected 200, got ${res.status}: ${JSON.stringify(res.body)}`);
    const saved = await Order.findById(order._id).lean();
    assert.equal(saved.total, 360, `total should be 360 (400 − 10%), got ${saved.total}`);
    assert.equal(saved.payment?.amount ?? saved.payment?.split?.[0]?.amount, 360);
    assert.equal(saved.discountAmount, 40, `discountAmount should be 40, got ${saved.discountAmount}`);
    assert.equal(saved.manualDiscount?.discountType, 'percentage', 'stored discountType must be normalized');
  });

  test("settleCounterOrder with preset {type:'flat', value:50}: ₹50 off ₹400", async () => {
    const restaurant = await seedRestaurant();
    const order = await seedCounterOrder(restaurant._id);

    const res = await supertestP(app)
      .post(`/settle/${restaurant._id}/orders/${order._id}/settle`)
      .send({
        paymentMethod: 'cash',
        manualDiscount: { name: 'Flat 50', type: 'flat', value: 50 },
      });

    assert.equal(res.status, 200, `expected 200, got ${res.status}: ${JSON.stringify(res.body)}`);
    const saved = await Order.findById(order._id).lean();
    assert.equal(saved.total, 350, `total should be 350 (400 − 50), got ${saved.total}`);
    assert.equal(saved.manualDiscount?.discountType, 'fixed', 'stored discountType must be normalized');
  });

  test("settleCounterOrder percentage honors maxAmount: 10% of 400 capped at ₹20", async () => {
    const restaurant = await seedRestaurant();
    const order = await seedCounterOrder(restaurant._id);

    const res = await supertestP(app)
      .post(`/settle/${restaurant._id}/orders/${order._id}/settle`)
      .send({
        paymentMethod: 'cash',
        manualDiscount: { name: '10% upto 20', type: 'percent', value: 10, maxAmount: 20 },
      });

    assert.equal(res.status, 200, `expected 200, got ${res.status}: ${JSON.stringify(res.body)}`);
    const saved = await Order.findById(order._id).lean();
    assert.equal(saved.total, 380, `total should be 380 (10% capped at 20), got ${saved.total}`);
    assert.equal(saved.discountAmount, 20, `discountAmount should be 20, got ${saved.discountAmount}`);
  });

  test("pay-&-punch createManualOrder with preset {type:'percent', value:10}: ₹40 off ₹400", async () => {
    const restaurant = await seedRestaurant();
    const MenuItem = mongoose.model('MenuItem');
    const item = await MenuItem.create({
      restaurantId: restaurant._id,
      category: 'Food',
      name: 'Burger',
      price: 200,
      isAvailable: true,
      availabilityMode: 'manual',
    });

    const res = await supertestP(app)
      .post(`/manual/${restaurant._id}/orders`)
      .send({
        orderType: 'counter',
        items: [{ menuItemId: item._id.toString(), quantity: 2, price: 200 }],
        paymentMethod: 'cash',
        manualDiscount: { name: '10% off', type: 'percent', value: 10 },
      });

    assert.equal(res.status, 201, `expected 201, got ${res.status}: ${JSON.stringify(res.body)}`);
    const saved = await Order.findOne({ restaurantId: restaurant._id }).lean();
    assert.equal(saved.total, 360, `total should be 360 (400 − 10%), got ${saved.total}`);
    assert.equal(saved.discountAmount, 40, `discountAmount should be 40, got ${saved.discountAmount}`);
    assert.equal(saved.manualDiscount?.discountType, 'percentage', 'stored discountType must be normalized');
  });
});
