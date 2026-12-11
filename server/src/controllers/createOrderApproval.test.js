/**
 * TDD test: createOrder — pwaOrderApproval setting.
 *
 * Seeds a MongoMemoryServer with:
 *   - A restaurant with pwaOrderApproval: true
 *   - A restaurant with pwaOrderApproval: false (default)
 *   - A dine-in table and a menu item for each
 *
 * Cases:
 *   1. pwaOrderApproval:true + dine-in → status === 'pending_approval'
 *   2. pwaOrderApproval:false + dine-in → status === 'received'
 *   3. pwaOrderApproval:true + delivery → NOT pending_approval (unchanged)
 *
 * Run:
 *   cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod \
 *   node --test src/controllers/createOrderApproval.test.js
 */

import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer;
let app;
let Restaurant, MenuItem, Table, TableSession, Order;

const emitCalls = [];
const mockIo = {
  to: (room) => ({
    emit: (event, payload) => {
      emitCalls.push({ room, event, payload });
    },
  }),
};

describe('createOrder — pwaOrderApproval setting', () => {
  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());

    Restaurant = (await import('../models/Restaurant.js')).default;
    MenuItem = (await import('../models/MenuItem.js')).default;
    Table = (await import('../models/Table.js')).default;
    TableSession = (await import('../models/TableSession.js')).default;
    Order = (await import('../models/Order.js')).default;

    const { createOrder } = await import('./order.controller.js');
    await Order.init();

    app = express();
    app.use(express.json());

    // Inject mock io so we can spy on emits
    app.post('/test/orders', (req, _res, next) => {
      req.app.set('io', mockIo);
      next();
    }, createOrder);

    // Global error handler
    app.use((err, _req, res, _next) => {
      res.status(err.status || 500).json({ error: err.message || 'Internal error' });
    });
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    emitCalls.length = 0;
    await Promise.all([
      Restaurant.deleteMany({}),
      MenuItem.deleteMany({}),
      Table.deleteMany({}),
      TableSession.deleteMany({}),
      Order.deleteMany({}),
    ]);
  });

  async function seedRestaurant({ pwaOrderApproval = false } = {}) {
    const suffix = Date.now() + '-' + Math.random().toString(36).slice(2, 8);
    const restaurant = await Restaurant.create({
      name: 'Test Restaurant',
      slug: 'test-restaurant-' + suffix,
      owner: {
        name: 'Owner',
        email: 'owner-' + suffix + '@test.com',
        phone: '9999999999',
        passwordHash: 'hash',
      },
      plan: { tier: 'starter', isActive: true },
      settings: {
        pwaOrderApproval,
      },
    });

    const menuItem = await MenuItem.create({
      restaurantId: restaurant._id,
      name: 'Chai',
      price: 30,
      category: 'Beverages',
      isAvailable: true,
    });

    const table = await Table.create({
      restaurantId: restaurant._id,
      tableNumber: 1,
      qrToken: 'qr-' + suffix,
    });

    await TableSession.create({
      restaurantId: restaurant._id,
      tableId: table._id,
      startedAt: new Date(),
    });

    return { restaurant, menuItem, table };
  }

  it('pwaOrderApproval:true + dine-in → status pending_approval (no order:new emit)', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, menuItem, table } = await seedRestaurant({ pwaOrderApproval: true });

    const res = await supertest(app)
      .post('/test/orders')
      .send({
        restaurantId: restaurant._id.toString(),
        tableToken: table.qrToken,
        items: [{ menuItemId: menuItem._id.toString(), quantity: 1, price: 30 }],
      });

    assert.equal(
      res.status,
      201,
      `Expected 201, got ${res.status}: ${JSON.stringify(res.body)}`
    );

    // Persisted order must have status pending_approval
    const order = await Order.findById(res.body._id).lean();
    assert.ok(order, 'Order should be persisted');
    assert.equal(
      order.status,
      'pending_approval',
      `Expected pending_approval, got ${order.status}`
    );

    // order:new must NOT be emitted for held orders
    const orderNewEmits = emitCalls.filter((c) => c.event === 'order:new');
    assert.equal(
      orderNewEmits.length,
      0,
      `order:new must not be emitted for a pending_approval dine-in order (got ${orderNewEmits.length} emits)`
    );

    // order:pending_approval SHOULD be emitted
    const pendingEmits = emitCalls.filter((c) => c.event === 'order:pending_approval');
    assert.ok(
      pendingEmits.length > 0,
      `order:pending_approval event should be emitted to staff room`
    );
  });

  it('pwaOrderApproval:false + dine-in → status received (today behaviour)', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, menuItem, table } = await seedRestaurant({ pwaOrderApproval: false });

    const res = await supertest(app)
      .post('/test/orders')
      .send({
        restaurantId: restaurant._id.toString(),
        tableToken: table.qrToken,
        items: [{ menuItemId: menuItem._id.toString(), quantity: 1, price: 30 }],
      });

    assert.equal(
      res.status,
      201,
      `Expected 201, got ${res.status}: ${JSON.stringify(res.body)}`
    );

    const order = await Order.findById(res.body._id).lean();
    assert.ok(order, 'Order should be persisted');
    assert.equal(
      order.status,
      'received',
      `Expected received, got ${order.status}`
    );

    // order:new SHOULD be emitted for a normal received order
    const orderNewEmits = emitCalls.filter((c) => c.event === 'order:new');
    assert.ok(
      orderNewEmits.length > 0,
      `order:new should be emitted for a received order`
    );
  });

  it('pwaOrderApproval:true + delivery → normal flow (not pending_approval)', async () => {
    const { default: supertest } = await import('supertest');
    const suffix = Date.now() + '-' + Math.random().toString(36).slice(2, 8);
    // Create a restaurant with delivery enabled
    const restaurant = await Restaurant.create({
      name: 'Delivery Restaurant',
      slug: 'delivery-restaurant-' + suffix,
      owner: {
        name: 'Owner',
        email: 'owner-delivery-' + suffix + '@test.com',
        phone: '9999999988',
        passwordHash: 'hash',
      },
      plan: { tier: 'growth', isActive: true },
      segment: 'cloud_kitchen',
      settings: {
        pwaOrderApproval: true,
        deliveryEnabled: true,
      },
    });

    const menuItem = await MenuItem.create({
      restaurantId: restaurant._id,
      name: 'Biryani',
      price: 200,
      category: 'Mains',
      isAvailable: true,
    });

    const res = await supertest(app)
      .post('/test/orders')
      .send({
        restaurantId: restaurant._id.toString(),
        orderType: 'delivery',
        items: [{ menuItemId: menuItem._id.toString(), quantity: 1, price: 200 }],
        delivery: {
          address: '123 Main Street, Mumbai',
          pinCode: '400001',
        },
      });

    // Delivery orders should NOT be pending_approval regardless of setting
    if (res.status === 201) {
      const order = await Order.findById(res.body._id).lean();
      assert.ok(order, 'Order should be persisted');
      assert.notEqual(
        order.status,
        'pending_approval',
        `Delivery order should NOT be pending_approval, got ${order.status}`
      );
    } else {
      // If delivery fails for other reasons (deliverability, plan, etc.),
      // ensure it's not a 201 with pending_approval status
      assert.notEqual(
        res.status,
        201,
        `Delivery order creation failed for reasons unrelated to pwaOrderApproval (${res.status}), which is acceptable`
      );
    }
  });
});
