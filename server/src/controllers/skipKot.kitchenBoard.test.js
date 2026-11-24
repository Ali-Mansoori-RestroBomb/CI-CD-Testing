/**
 * Issue #313 (Sip & Kush, 2026-11-23): "Skip KOT" on Fast POS / Super Flash POS
 * stopped the KOT *printing*, but the order still appeared on the Kitchen
 * Pickup Board (KDS). The flag was only read to gate printOrderKOT and was never
 * stored on the Order, so the kitchen-view queries (`GET /orders?view=kitchen`,
 * `GET /kds/plan`) had nothing to filter on.
 *
 * These assert the whole contract: a skipped order is recorded as such, stays on
 * every normal (management) list, and never reaches either kitchen read path —
 * on every channel the POS screens send it from (counter, dine-in table,
 * delivery). A later round sent WITHOUT skip must bring the token back, or the
 * kitchen never sees food it has to cook.
 */
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('skipKot keeps an order off the kitchen board (#313)', () => {
  let mongoServer, app, Restaurant, Table, MenuItem, Order, PrintJob;

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());

    Restaurant = (await import('../models/Restaurant.js')).default;
    Table = (await import('../models/Table.js')).default;
    MenuItem = (await import('../models/MenuItem.js')).default;
    Order = (await import('../models/Order.js')).default;
    PrintJob = (await import('../models/PrintJob.js')).default;

    const { createManualOrder, listOrders, addOrderRound } = await import('./order.controller.js');
    const { getKdsPlan } = await import('./kds.controller.js');
    await Order.init();
    await PrintJob.init();

    const express = (await import('express')).default;
    app = express();
    app.use(express.json());
    app.use('/test/:restaurantId', (req, _res, next) => {
      req.user = { id: 'test-owner', role: 'owner', restaurantId: req.params.restaurantId };
      req.app.set('io', null);
      next();
    });
    app.post('/test/:restaurantId/orders/manual', createManualOrder);
    app.post('/test/:restaurantId/orders/:orderId/round', addOrderRound);
    app.get('/test/:restaurantId/orders', listOrders);
    app.get('/test/:restaurantId/kds/plan', getKdsPlan);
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
      PrintJob.deleteMany({}),
    ]);
  });

  async function seed() {
    const restaurant = await Restaurant.create({
      name: 'Skip Kot Cafe',
      slug: 'skip-kot-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8),
      segment: 'cafe',
      orderType: 'delivery',
      owner: {
        name: 'Owner',
        email: 'owner-' + Math.random().toString(36).slice(2) + '@x.com',
        phone: '0000000000',
        passwordHash: 'h',
      },
      plan: { tier: 'growth', isActive: true },
      settings: {
        gstRatePercent: 5,
        timezone: 'Asia/Kolkata',
        printerType: 'agent',
        kot: { enabled: true },
        deliveryEnabled: true,
      },
    });
    const menuItem = await MenuItem.create({
      restaurantId: restaurant._id,
      name: 'Green Tea',
      price: 60,
      isAvailable: true,
      category: 'Beverages',
    });
    const table = await Table.create({
      restaurantId: restaurant._id,
      tableNumber: 1,
      tableType: 'dine_in',
      isActive: true,
      qrToken: 'dinein_skipkot_' + Date.now() + Math.random().toString(36).slice(2, 6),
    });
    return { restaurant, menuItem, table };
  }

  async function kitchenIds(supertest, rid) {
    const res = await supertest(app)
      .get(`/test/${rid}/orders`)
      .query({ status: 'received,preparing,ready,out_for_delivery', view: 'kitchen' });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const list = Array.isArray(res.body) ? res.body : res.body.orders;
    return list.map((o) => String(o._id));
  }

  async function planIds(supertest, rid) {
    const res = await supertest(app).get(`/test/${rid}/kds/plan`);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    return JSON.stringify(res.body);
  }

  async function managementIds(supertest, rid) {
    const res = await supertest(app).get(`/test/${rid}/orders`).query({ limit: 100 });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const list = Array.isArray(res.body) ? res.body : res.body.orders;
    return list.map((o) => String(o._id));
  }

  const channels = {
    counter: ({ menuItem }) => ({ orderType: 'counter', isTakeaway: true }),
    'dine-in table': ({ table }) => ({ tableId: table._id.toString() }),
    delivery: () => ({
      orderType: 'delivery',
      delivery: { address: '12 MG Road', pinCode: '380001' },
    }),
  };

  for (const [name, extra] of Object.entries(channels)) {
    test(`${name}: skipKot order is stored as skipped, off both kitchen reads, still on the orders list`, async () => {
      const { default: supertest } = await import('supertest');
      const seeded = await seed();
      const rid = seeded.restaurant._id.toString();
      const items = [{ menuItemId: seeded.menuItem._id.toString(), quantity: 1 }];

      const skipped = await supertest(app)
        .post(`/test/${rid}/orders/manual`)
        .send({ ...extra(seeded), items, skipKot: true });
      assert.equal(skipped.status, 201, JSON.stringify(skipped.body));

      const normal = await supertest(app)
        .post(`/test/${rid}/orders/manual`)
        .send({ ...extra(seeded), items });
      assert.equal(normal.status, 201, JSON.stringify(normal.body));

      const saved = await Order.findById(skipped.body._id).lean();
      assert.equal(saved.kotSkipped, true, 'the skip must be recorded on the order');
      assert.equal((saved.kotPrints || []).length, 0, 'no KOT printed');
      assert.equal(await PrintJob.countDocuments({ orderId: saved._id, printerKey: 'kot' }), 0);

      const kitchen = await kitchenIds(supertest, rid);
      assert.ok(!kitchen.includes(String(skipped.body._id)), 'skipped order must not reach the kitchen board');
      assert.ok(kitchen.includes(String(normal.body._id)), 'a normal order still reaches the kitchen board');

      const plan = await planIds(supertest, rid);
      assert.ok(!plan.includes(String(skipped.body._id)), 'skipped order must not reach the KDS plan');
      assert.ok(plan.includes(String(normal.body._id)), 'a normal order still reaches the KDS plan');

      const mgmt = await managementIds(supertest, rid);
      assert.ok(mgmt.includes(String(skipped.body._id)), 'skipped order is still a sale on the orders list');
    });
  }

  test('a normal round added to a skipped token brings it back to the kitchen', async () => {
    const { default: supertest } = await import('supertest');
    const seeded = await seed();
    const rid = seeded.restaurant._id.toString();
    const items = [{ menuItemId: seeded.menuItem._id.toString(), quantity: 1 }];

    const tok = await supertest(app)
      .post(`/test/${rid}/orders/manual`)
      .send({ orderType: 'counter', items, skipKot: true });
    assert.equal(tok.status, 201, JSON.stringify(tok.body));
    assert.ok(!(await kitchenIds(supertest, rid)).includes(String(tok.body._id)));

    // A skipped round keeps it off.
    const r1 = await supertest(app).post(`/test/${rid}/orders/${tok.body._id}/round`).send({ items, skipKot: true });
    assert.equal(r1.status, 200, JSON.stringify(r1.body));
    assert.ok(!(await kitchenIds(supertest, rid)).includes(String(tok.body._id)));

    // A round the kitchen must cook makes the token visible.
    const r2 = await supertest(app).post(`/test/${rid}/orders/${tok.body._id}/round`).send({ items });
    assert.equal(r2.status, 200, JSON.stringify(r2.body));
    assert.ok((await kitchenIds(supertest, rid)).includes(String(tok.body._id)));
    assert.equal((await Order.findById(tok.body._id).lean()).kotSkipped, false);
  });
});
