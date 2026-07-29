/**
 * listOrders `paymentMethod` filter — filter the Orders page by how a bill was paid.
 *
 * Follows the same tender rules as every money report (`utils/paymentTender.js`):
 * legacy `manual` counts as cash, and a split-tender bill matches EVERY method it
 * was actually paid with (its top-level `paymentMethod` collapses to 'manual', so
 * matching on that alone would file a upi+card split under Cash).
 *
 * Run:
 *   cd server && MONGOMS_ARCH=arm64 node --test --test-timeout=60000 \
 *     src/controllers/listOrders.paymentMethod.test.js
 */
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('listOrders — payment method filter', () => {
  let mongoServer, app, Restaurant, Order, listOrders;

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());

    Restaurant = (await import('../models/Restaurant.js')).default;
    Order = (await import('../models/Order.js')).default;
    ({ listOrders } = await import('./order.controller.js'));
    await Order.init();

    app = express();
    app.use(express.json());
    app.get('/test/:restaurantId/orders', (req, _res, next) => {
      req.user = { id: 'owner-id', role: 'owner', restaurantId: req.params.restaurantId };
      req.app.set('io', null);
      next();
    }, listOrders);
  });

  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });
  beforeEach(async () => { await Promise.all([Restaurant.deleteMany({}), Order.deleteMany({})]); });

  async function seed() {
    const restaurant = await Restaurant.create({
      name: 'Method Cafe',
      slug: 'method-cafe-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8),
      owner: { name: 'Owner', email: 'owner-' + Math.random().toString(36).slice(2) + '@x.com', phone: '0000000000', passwordHash: 'h' },
      plan: { tier: 'starter', isActive: true },
      settings: { gstRatePercent: 0, timezone: 'Asia/Kolkata' },
    });
    const mk = (n, extra) => Order.create({
      restaurantId: restaurant._id, orderNumber: n, orderType: 'counter', tableType: 'counter',
      status: 'served', items: [{ name: 'Chai', price: 100, quantity: 1 }], total: 100,
      payment: { status: 'paid' }, ...extra,
    });
    await mk('ORD-CASH', { paymentMethod: 'cash' });
    await mk('ORD-UPI', { paymentMethod: 'upi' });
    await mk('ORD-CARD', { paymentMethod: 'card' });
    await mk('ORD-MANUAL', { paymentMethod: 'manual' });                 // legacy → cash
    await mk('ORD-UNPAID', { paymentMethod: null, payment: { status: 'pending' } });
    await mk('ORD-SPLIT', {                                              // cash 40 + upi 60
      paymentMethod: 'manual',
      payment: { status: 'paid', split: [{ method: 'cash', amount: 40 }, { method: 'upi', amount: 60 }] },
    });
    return restaurant._id.toString();
  }

  const numbersFor = async (rid, method) => {
    const { default: supertest } = await import('supertest');
    const res = await supertest(app).get(`/test/${rid}/orders?paymentMethod=${method}`).expect(200);
    return res.body.orders.map((o) => o.orderNumber).sort();
  };

  test('cash includes legacy manual and the cash leg of a split', async () => {
    const rid = await seed();
    assert.deepEqual(await numbersFor(rid, 'cash'), ['ORD-CASH', 'ORD-MANUAL', 'ORD-SPLIT']);
  });

  test('upi matches single-tender UPI and the UPI leg of a split', async () => {
    const rid = await seed();
    assert.deepEqual(await numbersFor(rid, 'upi'), ['ORD-SPLIT', 'ORD-UPI']);
  });

  test('card does NOT match a cash+upi split', async () => {
    const rid = await seed();
    assert.deepEqual(await numbersFor(rid, 'card'), ['ORD-CARD']);
  });

  test('an unknown method filters nothing out', async () => {
    const rid = await seed();
    const { default: supertest } = await import('supertest');
    const res = await supertest(app).get(`/test/${rid}/orders?paymentMethod=bogus`).expect(200);
    assert.equal(res.body.total, 6);
  });

  test('no paymentMethod param returns every order', async () => {
    const rid = await seed();
    const { default: supertest } = await import('supertest');
    const res = await supertest(app).get(`/test/${rid}/orders`).expect(200);
    assert.equal(res.body.total, 6);
  });

  test('combines with paymentStatus rather than replacing it', async () => {
    const rid = await seed();
    const { default: supertest } = await import('supertest');
    const res = await supertest(app).get(`/test/${rid}/orders?paymentMethod=cash&paymentStatus=paid`).expect(200);
    assert.deepEqual(res.body.orders.map((o) => o.orderNumber).sort(), ['ORD-CASH', 'ORD-MANUAL', 'ORD-SPLIT']);
  });

  test('combines with search without clobbering its $or', async () => {
    const rid = await seed();
    const { default: supertest } = await import('supertest');
    const res = await supertest(app).get(`/test/${rid}/orders?paymentMethod=cash&search=ORD-SPLIT`).expect(200);
    assert.deepEqual(res.body.orders.map((o) => o.orderNumber), ['ORD-SPLIT']);
  });
});
