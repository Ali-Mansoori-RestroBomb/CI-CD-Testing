/**
 * Guard test: takeaway (counter) orders appear in the kitchen list and
 * updateOrderStatus advances the status without needing a KDS.
 *
 * Run:
 *   cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod \
 *     node --test --test-timeout=60000 \
 *     src/controllers/listOrders.takeaway.test.js
 */
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('takeaway KDS+Orders visibility + POS status advance', () => {
  let mongoServer, app, Restaurant, MenuItem, Order;
  let listOrders, updateOrderStatus;

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());

    Restaurant = (await import('../models/Restaurant.js')).default;
    MenuItem = (await import('../models/MenuItem.js')).default;
    Order = (await import('../models/Order.js')).default;
    const ctrl = await import('./order.controller.js');
    listOrders = ctrl.listOrders;
    updateOrderStatus = ctrl.updateOrderStatus;

    await Order.init();

    // Minimal Express app — no auth middleware so we control req.user directly.
    app = express();
    app.use(express.json());

    app.get(
      '/test/:restaurantId/orders',
      (req, _res, next) => {
        req.user = { id: 'owner-id', role: 'owner', restaurantId: req.params.restaurantId };
        req.app.set('io', null);
        next();
      },
      listOrders
    );

    app.patch(
      '/test/:restaurantId/orders/:orderId/status',
      (req, _res, next) => {
        req.user = { id: 'owner-id', role: 'owner', restaurantId: req.params.restaurantId };
        req.params.rid = req.params.restaurantId;
        req.app.set('io', null);
        next();
      },
      updateOrderStatus
    );
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await Promise.all([Restaurant.deleteMany({}), MenuItem.deleteMany({}), Order.deleteMany({})]);
  });

  async function seedRestaurant() {
    return Restaurant.create({
      name: 'Takeaway Cafe',
      slug: 'takeaway-cafe-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8),
      orderType: 'takeaway',
      owner: {
        name: 'Owner',
        email: 'owner-' + Math.random().toString(36).slice(2) + '@x.com',
        phone: '0000000000',
        passwordHash: 'h',
      },
      plan: { tier: 'starter', isActive: true },
      settings: { gstRatePercent: 0, timezone: 'Asia/Kolkata' },
    });
  }

  test('counter order appears in listOrders with view=kitchen', async () => {
    const { default: supertest } = await import('supertest');
    const restaurant = await seedRestaurant();
    const rid = restaurant._id.toString();

    // Insert a counter (takeaway) order directly — simulates a Fast POS manual order.
    const order = await Order.create({
      restaurantId: restaurant._id,
      orderNumber: 'ORD-0001',
      orderType: 'counter',
      tableType: 'counter',
      status: 'received',
      items: [{ name: 'Chai', price: 50, quantity: 1 }],
      total: 50,
    });

    const res = await supertest(app)
      .get(`/test/${rid}/orders?view=kitchen`)
      .expect(200);

    assert.ok(Array.isArray(res.body.orders), 'response.orders should be an array');
    assert.ok(res.body.total >= 1, `expected total >= 1, got ${res.body.total}`);

    const found = res.body.orders.find((o) => o._id === order._id.toString());
    assert.ok(found, 'takeaway/counter order must appear in view=kitchen response');
    assert.equal(found.orderType, 'counter', 'orderType should be counter');
    assert.equal(found.status, 'received', 'status should be received');
  });

  test('pending_approval counter order is excluded from kitchen view', async () => {
    const { default: supertest } = await import('supertest');
    const restaurant = await seedRestaurant();
    const rid = restaurant._id.toString();

    await Order.create({
      restaurantId: restaurant._id,
      orderNumber: 'ORD-0002',
      orderType: 'counter',
      tableType: 'counter',
      status: 'pending_approval',
      items: [{ name: 'Chai', price: 50, quantity: 1 }],
      total: 50,
    });

    const res = await supertest(app)
      .get(`/test/${rid}/orders?view=kitchen`)
      .expect(200);

    const found = res.body.orders.find((o) => o.status === 'pending_approval');
    assert.equal(found, undefined, 'pending_approval orders must NOT appear in kitchen view');
  });

  test('updateOrderStatus advances counter order to ready (POS-driven, no KDS)', async () => {
    const { default: supertest } = await import('supertest');
    const restaurant = await seedRestaurant();
    const rid = restaurant._id.toString();

    const order = await Order.create({
      restaurantId: restaurant._id,
      orderNumber: 'ORD-0003',
      orderType: 'counter',
      tableType: 'counter',
      status: 'received',
      items: [{ name: 'Coffee', price: 60, quantity: 1 }],
      total: 60,
    });

    const res = await supertest(app)
      .patch(`/test/${rid}/orders/${order._id}/status`)
      .send({ status: 'ready' })
      .expect(200);

    assert.equal(res.body.status, 'ready', 'response.status should be ready');
    assert.ok(res.body.readyAt, 'readyAt should be set when status is ready');

    const reloaded = await Order.findById(order._id).lean();
    assert.equal(reloaded.status, 'ready', 'DB status should be ready');
    assert.ok(reloaded.readyAt, 'DB readyAt should be set');
  });

  test('updateOrderStatus rejects invalid status', async () => {
    const { default: supertest } = await import('supertest');
    const restaurant = await seedRestaurant();
    const rid = restaurant._id.toString();

    const order = await Order.create({
      restaurantId: restaurant._id,
      orderNumber: 'ORD-0004',
      orderType: 'counter',
      tableType: 'counter',
      status: 'received',
      items: [{ name: 'Tea', price: 30, quantity: 1 }],
      total: 30,
    });

    const res = await supertest(app)
      .patch(`/test/${rid}/orders/${order._id}/status`)
      .send({ status: 'bogus' })
      .expect(400);

    assert.ok(res.body.error, 'should return an error message');
  });
});
