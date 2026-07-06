import { describe, test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('settleCounterOrder — delivery orders', () => {
  let mongoServer, app, Restaurant, Order;

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    Order = (await import('../models/Order.js')).default;
    await Order.init();
    const { settleCounterOrder } = await import('./order.controller.js');
    app = express();
    app.use(express.json());
    app.post(
      '/test/:restaurantId/orders/:orderId/settle',
      (req, _res, next) => {
        req.user = { id: new mongoose.Types.ObjectId().toString(), name: 'Cashier', role: 'cashier', restaurantId: req.params.restaurantId };
        req.app.set('io', null);
        next();
      },
      settleCounterOrder,
    );
  });

  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

  beforeEach(async () => {
    for (const coll of Object.values(mongoose.connection.collections)) await coll.deleteMany({});
  });

  async function seedRestaurant() {
    return Restaurant.create({
      name: 'Delivery Settle Cafe',
      slug: 'deliv-settle-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
      owner: { name: 'Owner', email: `o-${Math.random().toString(36).slice(2)}@x.com`, phone: '9000000000', passwordHash: 'h' },
      plan: { tier: 'growth', isActive: true },
      settings: { gstRatePercent: 0, printerType: 'none' },
    });
  }

  async function seedDeliveryOrder(restaurantId, { status = 'out_for_delivery', total = 550 } = {}) {
    return Order.create({
      restaurantId,
      orderType: 'delivery',
      source: 'direct',
      tableType: 'counter',
      status,
      customerPhone: '9876543210',
      items: [{ name: 'Chai', price: 50, quantity: 1, originalPrice: 50 }],
      subtotal: 500,
      deliveryCharge: 50,
      total,
      delivery: { address: '12 Main St', pinCode: '400001' },
      charges: [],
    });
  }

  test('settles a delivery order: payment paid, fulfillment status preserved', async () => {
    const { default: supertest } = await import('supertest');
    const restaurant = await seedRestaurant();
    const order = await seedDeliveryOrder(restaurant._id, { status: 'out_for_delivery' });

    const res = await supertest(app)
      .post(`/test/${restaurant._id}/orders/${order._id}/settle`)
      .send({ paymentMethod: 'cash' });

    assert.equal(res.status, 200, `expected 200, got ${res.status}: ${JSON.stringify(res.body)}`);
    const saved = await Order.findById(order._id).lean();
    assert.equal(saved.payment?.status, 'paid', 'delivery order should be marked paid');
    assert.equal(saved.paymentMethod, 'cash');
    assert.equal(saved.status, 'out_for_delivery', 'settling must NOT change the delivery fulfillment status');
  });

  test('rejects a dine-in order (409)', async () => {
    const { default: supertest } = await import('supertest');
    const restaurant = await seedRestaurant();
    const order = await Order.create({
      restaurantId: restaurant._id, orderType: 'dine_in', tableType: 'dine_in', status: 'served',
      items: [{ name: 'Chai', price: 50, quantity: 1, originalPrice: 50 }], subtotal: 50, total: 50, charges: [],
    });
    const res = await supertest(app)
      .post(`/test/${restaurant._id}/orders/${order._id}/settle`)
      .send({ paymentMethod: 'cash' });
    assert.equal(res.status, 409, `dine-in: expected 409, got ${res.status}`);
  });
});
