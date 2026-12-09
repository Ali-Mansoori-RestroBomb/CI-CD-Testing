/**
 * Bogus/internal orders are a separate section on the Orders page:
 *  - scope=internal lists ONLY internal punches
 *  - the normal tabs (e.g. scope=counter / no scope) EXCLUDE internal punches
 *  - view=kitchen still INCLUDES them (the kitchen must cook them)
 *  - ordersSummary keeps internal out of totalOrders and reports countsByTab.internal
 *
 * Run:
 *   cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod \
 *     node --test --test-timeout=60000 src/controllers/internalSeparation.test.js
 */
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('internal/bogus orders — separate section', () => {
  let mongoServer, app, Restaurant, Order, listOrders, ordersSummary;

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    Order = (await import('../models/Order.js')).default;
    const ctrl = await import('./order.controller.js');
    listOrders = ctrl.listOrders;
    ordersSummary = ctrl.ordersSummary;
    await Order.init();

    app = express();
    app.use(express.json());
    const inject = (req, _res, next) => {
      req.user = { id: 'owner-id', role: 'owner', restaurantId: req.params.restaurantId };
      req.app.set('io', null);
      next();
    };
    app.get('/test/:restaurantId/orders', inject, listOrders);
    app.get('/test/:restaurantId/orders/summary', inject, ordersSummary);
  });

  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

  beforeEach(async () => { await Promise.all([Restaurant.deleteMany({}), Order.deleteMany({})]); });

  async function seed() {
    const restaurant = await Restaurant.create({
      name: 'Cafe', slug: 'cafe-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8),
      owner: { name: 'O', email: 'o-' + Math.random().toString(36).slice(2) + '@x.com', phone: '0000000000', passwordHash: 'h' },
      plan: { tier: 'starter', isActive: true }, settings: { timezone: 'Asia/Kolkata' },
    });
    const rid = restaurant._id;
    // one real, SETTLED counter sale
    await Order.create({ restaurantId: rid, orderNumber: 'ORD-1', orderType: 'counter', tableType: 'counter', status: 'received', total: 100, payment: { status: 'paid', paidAt: new Date() }, items: [{ name: 'Chai', price: 100, quantity: 1 }] });
    // one bogus/internal punch
    await Order.create({ restaurantId: rid, orderNumber: 'ORD-2', orderType: 'counter', tableType: 'counter', status: 'received', total: 0, items: [{ name: 'Chai', price: 100, quantity: 1 }], internal: { isInternal: true, reason: 'staff_meal', staffName: 'Ramesh', costValue: 40, menuValue: 100 } });
    return rid.toString();
  }

  test('scope=internal lists only the internal punch', async () => {
    const { default: supertest } = await import('supertest');
    const rid = await seed();
    const res = await supertest(app).get(`/test/${rid}/orders?scope=internal`).expect(200);
    assert.equal(res.body.orders.length, 1);
    assert.equal(res.body.orders[0].orderNumber, 'ORD-2');
    assert.equal(res.body.orders[0].internal.isInternal, true);
  });

  test('normal tab (scope=counter) excludes the internal punch', async () => {
    const { default: supertest } = await import('supertest');
    const rid = await seed();
    const res = await supertest(app).get(`/test/${rid}/orders?scope=counter`).expect(200);
    assert.equal(res.body.orders.length, 1);
    assert.equal(res.body.orders[0].orderNumber, 'ORD-1');
  });

  test('kitchen view still includes the internal punch', async () => {
    const { default: supertest } = await import('supertest');
    const rid = await seed();
    const res = await supertest(app).get(`/test/${rid}/orders?view=kitchen`).expect(200);
    const found = res.body.orders.find((o) => o.orderNumber === 'ORD-2');
    assert.ok(found, 'internal punch must still appear in the kitchen view');
  });

  test('summary keeps internal out of totalOrders and reports countsByTab.internal', async () => {
    const { default: supertest } = await import('supertest');
    const rid = await seed();
    const res = await supertest(app).get(`/test/${rid}/orders/summary`).expect(200);
    assert.equal(res.body.totalOrders, 1);            // only the real sale
    assert.equal(res.body.countsByTab.internal, 1);   // the bogus punch, counted separately
    assert.equal(res.body.countsByTab.counter, 1);    // real counter sale only
  });
});
