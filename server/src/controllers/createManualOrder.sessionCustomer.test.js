// createManualOrder — dine-in punch stamps the customer onto the TableSession (not just the
// order), so the bill / loyalty lookup / settle sheet see the customer captured in Fast POS.
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('createManualOrder — dine-in customer persists to the session', () => {
  let mongoServer, app, Restaurant, Table, MenuItem, Order, TableSession, Customer;

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    Table = (await import('../models/Table.js')).default;
    MenuItem = (await import('../models/MenuItem.js')).default;
    Order = (await import('../models/Order.js')).default;
    TableSession = (await import('../models/TableSession.js')).default;
    Customer = (await import('../models/Customer.js')).default;
    const { createManualOrder } = await import('./order.controller.js');
    await Order.init();
    app = express();
    app.use(express.json());
    app.post(
      '/test/:restaurantId/orders/manual',
      (req, _res, next) => {
        req.user = { id: 'test-owner', role: 'owner', restaurantId: req.params.restaurantId };
        req.app.set('io', null);
        next();
      },
      createManualOrder
    );
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await Promise.all([
      Restaurant.deleteMany({}),
      Table.deleteMany({}),
      MenuItem.deleteMany({}),
      Order.deleteMany({}),
      TableSession.deleteMany({}),
      Customer.deleteMany({}),
    ]);
  });

  async function seed() {
    const restaurant = await Restaurant.create({
      name: 'Session Cust Cafe',
      slug: 'sess-cust-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8),
      orderType: 'delivery',
      owner: {
        name: 'Owner',
        email: 'owner-' + Math.random().toString(36).slice(2) + '@x.com',
        phone: '0000000000',
        passwordHash: 'h',
      },
      plan: { tier: 'starter', isActive: true },
      settings: { gstRatePercent: 0, timezone: 'Asia/Kolkata' },
    });
    const table = await Table.create({
      restaurantId: restaurant._id,
      tableNumber: 2,
      qrToken: 'qr-sc-' + Math.random().toString(36).slice(2),
      isActive: true,
    });
    const menuItem = await MenuItem.create({
      restaurantId: restaurant._id,
      name: 'Cappuccino',
      price: 180,
      isAvailable: true,
      category: 'Beverages',
    });
    return { restaurant, table, menuItem };
  }

  test('first dine-in punch stamps customerName + customerPhone on the open session', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, table, menuItem } = await seed();

    const res = await supertest(app)
      .post(`/test/${restaurant._id}/orders/manual`)
      .send({
        tableId: table._id.toString(),
        items: [{ menuItemId: menuItem._id.toString(), quantity: 1 }],
        customerName: 'Asha',
        customerPhone: '9876543210',
      });

    assert.equal(res.status, 201, `expected 201, got ${res.status}: ${JSON.stringify(res.body)}`);

    const session = await TableSession.findOne({ restaurantId: restaurant._id, tableId: table._id, endedAt: null }).lean();
    assert.ok(session, 'open session should exist');
    assert.equal(session.customerName, 'Asha', 'session should carry the punched customer name');
    assert.equal(session.customerPhone, '9876543210', 'session should carry the punched customer phone');
  });

  test('later punch does NOT clobber a customer already on the session (first-punch-wins)', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, table, menuItem } = await seed();

    // First punch sets the customer.
    await supertest(app)
      .post(`/test/${restaurant._id}/orders/manual`)
      .send({
        tableId: table._id.toString(),
        items: [{ menuItemId: menuItem._id.toString(), quantity: 1 }],
        customerName: 'Asha',
        customerPhone: '9876543210',
      });

    // Second punch on the same open session with a different customer — must not overwrite.
    const res2 = await supertest(app)
      .post(`/test/${restaurant._id}/orders/manual`)
      .send({
        tableId: table._id.toString(),
        items: [{ menuItemId: menuItem._id.toString(), quantity: 1 }],
        customerName: 'Someone Else',
        customerPhone: '9000000000',
      });
    assert.equal(res2.status, 201);

    const session = await TableSession.findOne({ restaurantId: restaurant._id, tableId: table._id, endedAt: null }).lean();
    assert.equal(session.customerName, 'Asha', 'first customer name must stick');
    assert.equal(session.customerPhone, '9876543210', 'first customer phone must stick');
  });

  test('punch stores the customer (name + phone) and attributes the order', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, table, menuItem } = await seed();

    const res = await supertest(app)
      .post(`/test/${restaurant._id}/orders/manual`)
      .send({
        tableId: table._id.toString(),
        items: [{ menuItemId: menuItem._id.toString(), quantity: 1 }],
        customerName: 'Ravi Kumar',
        customerPhone: '9812312312',
      });
    assert.equal(res.status, 201, `expected 201, got ${res.status}: ${JSON.stringify(res.body)}`);

    const cust = await Customer.findOne({ restaurantId: restaurant._id, phone: '9812312312' }).lean();
    assert.ok(cust, 'a Customer record should be created from the punch');
    assert.equal(cust.name, 'Ravi Kumar', 'customer name from Fast POS should be stored');
    assert.equal(cust.orderCount, 1, 'orderCount should be incremented to 1');
    assert.equal(cust.totalSpend, 180, 'totalSpend should equal the order total');
    assert.ok(cust.lastSeenAt, 'lastSeenAt must be set so a new customer sorts to the top of "Last visit"');

    const order = await Order.findById(res.body._id).lean();
    assert.equal(String(order.customerId), String(cust._id), 'order should be linked to the customer');
  });

  test('does NOT overwrite an existing customer name, but still bumps counters', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, table, menuItem } = await seed();
    await Customer.create({ restaurantId: restaurant._id, phone: '9800000001', name: 'Existing Name', orderCount: 2, totalSpend: 500 });

    const res = await supertest(app)
      .post(`/test/${restaurant._id}/orders/manual`)
      .send({
        tableId: table._id.toString(),
        items: [{ menuItemId: menuItem._id.toString(), quantity: 1 }],
        customerName: 'Different Name',
        customerPhone: '9800000001',
      });
    assert.equal(res.status, 201);

    const cust = await Customer.findOne({ restaurantId: restaurant._id, phone: '9800000001' }).lean();
    assert.equal(cust.name, 'Existing Name', 'must not clobber an existing customer name');
    assert.equal(cust.orderCount, 3, 'orderCount should go 2 → 3');
    assert.equal(cust.totalSpend, 680, 'totalSpend 500 + order 180 = 680');
  });

  test('fills a BLANK name on an existing customer from the punch', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, table, menuItem } = await seed();
    // Customer created earlier by loyalty with no name (the bug in the screenshot).
    await Customer.create({ restaurantId: restaurant._id, phone: '9800000002', name: '', loyaltyPoints: 24 });

    const res = await supertest(app)
      .post(`/test/${restaurant._id}/orders/manual`)
      .send({
        tableId: table._id.toString(),
        items: [{ menuItemId: menuItem._id.toString(), quantity: 1 }],
        customerName: 'Now Named',
        customerPhone: '9800000002',
      });
    assert.equal(res.status, 201);

    const cust = await Customer.findOne({ restaurantId: restaurant._id, phone: '9800000002' }).lean();
    assert.equal(cust.name, 'Now Named', 'a blank name should be filled from the punch');
    assert.equal(cust.loyaltyPoints, 24, 'existing loyalty points must be preserved');
  });
});
