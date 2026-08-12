/**
 * TDD for the cafe "Make Next" made-items split.
 *
 * Ticking an item on a cafe ticket used to make the row vanish — no undo,
 * no indication it worked, and a partial quantity (e.g. ×2 Cappuccino with
 * one made) re-rendered as ×1, indistinguishable from an order that only
 * ever wanted one. Fix: `buildCafeMakeNext` now also returns a `madeItems`
 * list per per-ticket `singles` card, carrying already-prepared items
 * separately from the outstanding ones — WITHOUT letting made items leak
 * into `batches` (that would tell the barista to make an already-made
 * drink again).
 *
 * Run:
 *   cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod \
 *     node --test --test-timeout=60000 \
 *     src/controllers/buildCafeMakeNext.madeItems.test.js
 */
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('buildCafeMakeNext: made items split from outstanding, excluded from batches', () => {
  let mongoServer, app, Restaurant, Order;
  let listOrders;

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());

    Restaurant = (await import('../models/Restaurant.js')).default;
    Order = (await import('../models/Order.js')).default;
    const ctrl = await import('./order.controller.js');
    listOrders = ctrl.listOrders;

    await Order.init();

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
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await Promise.all([Restaurant.deleteMany({}), Order.deleteMany({})]);
  });

  async function seedCafe() {
    return Restaurant.create({
      name: 'Made Items Cafe',
      slug: 'made-items-cafe-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8),
      segment: 'cafe',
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

  test('a fully-made item on one ticket is excluded from batches even when the same drink is outstanding on two other tickets', async () => {
    const { default: supertest } = await import('supertest');
    const restaurant = await seedCafe();
    const rid = restaurant._id.toString();
    const cappuccinoId = new mongoose.Types.ObjectId();
    const croissantId = new mongoose.Types.ObjectId();

    // Order A: Cappuccino already made (1 of 1), Croissant still outstanding
    // — so the order stays 'preparing' (not everything is done).
    const orderA = await Order.create({
      restaurantId: restaurant._id,
      orderNumber: 'ORD-A',
      orderType: 'counter',
      tableType: 'counter',
      status: 'preparing',
      items: [
        { name: 'Cappuccino', menuItemId: cappuccinoId, quantity: 1, preparedQty: 1, price: 100 },
        { name: 'Croissant', menuItemId: croissantId, quantity: 1, preparedQty: 0, price: 80 },
      ],
      total: 180,
    });

    // Orders B and C: Cappuccino outstanding, nothing made — these two alone
    // pool into a batch (same drink, 2 distinct orders).
    const orderB = await Order.create({
      restaurantId: restaurant._id,
      orderNumber: 'ORD-B',
      orderType: 'counter',
      tableType: 'counter',
      status: 'preparing',
      items: [{ name: 'Cappuccino', menuItemId: cappuccinoId, quantity: 1, preparedQty: 0, price: 100 }],
      total: 100,
    });
    const orderC = await Order.create({
      restaurantId: restaurant._id,
      orderNumber: 'ORD-C',
      orderType: 'counter',
      tableType: 'counter',
      status: 'preparing',
      items: [{ name: 'Cappuccino', menuItemId: cappuccinoId, quantity: 1, preparedQty: 0, price: 100 }],
      total: 100,
    });

    const res = await supertest(app)
      .get(`/test/${rid}/orders?view=kitchen`)
      .expect(200);

    const { batches, singles } = res.body;
    assert.ok(Array.isArray(batches), 'batches should be an array');
    assert.ok(Array.isArray(singles), 'singles should be an array');

    // --- batches: exactly one Cappuccino batch, from B + C only ---
    const capBatch = batches.find((b) => b.name === 'Cappuccino');
    assert.ok(capBatch, 'Cappuccino should batch across orders B and C');
    assert.equal(capBatch.totalQty, 2, 'batch total must be 2 (B + C outstanding only), not inflated by the already-made cup on A');
    const batchOrderIds = capBatch.entries.map((e) => e.orderId);
    assert.ok(!batchOrderIds.includes(orderA._id.toString()), 'order A (Cappuccino already made) must NOT appear in the batch entries');
    assert.ok(batchOrderIds.includes(orderB._id.toString()) && batchOrderIds.includes(orderC._id.toString()), 'batch must include B and C');

    // --- singles: order A gets its own card (Croissant still outstanding) ---
    const singleA = singles.find((s) => s.orderId === orderA._id.toString() || s.order?._id === orderA._id.toString());
    assert.ok(singleA, 'order A should have a singles card (Croissant is outstanding and unbatched)');

    // Outstanding list: only the Croissant — Cappuccino was fully made, so it
    // must not appear as still-to-make.
    const outstandingNames = singleA.items.map((i) => i.name);
    assert.deepEqual(outstandingNames, ['Croissant'], 'outstanding list on A must only contain Croissant');

    // Made list: the Cappuccino, with an honest quantity of 1.
    assert.ok(Array.isArray(singleA.madeItems), 'singles card must carry a madeItems array');
    assert.equal(singleA.madeItems.length, 1, 'exactly one made item (Cappuccino) on A');
    assert.equal(singleA.madeItems[0].name, 'Cappuccino');
    assert.equal(singleA.madeItems[0].quantity, 1);

    // --- orders B and C: their only item is fully absorbed into the batch,
    // so neither should show its own singles card (nothing left to show —
    // no outstanding, no made).
    const singleB = singles.find((s) => (s.orderId || s.order?._id) === orderB._id.toString());
    const singleC = singles.find((s) => (s.orderId || s.order?._id) === orderC._id.toString());
    assert.equal(singleB, undefined, 'order B has no unbatched outstanding items and nothing made — no card');
    assert.equal(singleC, undefined, 'order C has no unbatched outstanding items and nothing made — no card');
  });

  test('a partially-made item (×2, 1 made) appears in both lists on the same ticket with honest counts', async () => {
    const { default: supertest } = await import('supertest');
    const restaurant = await seedCafe();
    const rid = restaurant._id.toString();
    const cappuccinoId = new mongoose.Types.ObjectId();

    const orderD = await Order.create({
      restaurantId: restaurant._id,
      orderNumber: 'ORD-D',
      orderType: 'counter',
      tableType: 'counter',
      status: 'preparing',
      items: [{ name: 'Cappuccino', menuItemId: cappuccinoId, quantity: 2, preparedQty: 1, price: 100 }],
      total: 200,
    });

    const res = await supertest(app)
      .get(`/test/${rid}/orders?view=kitchen`)
      .expect(200);

    const { singles, batches } = res.body;
    // Only one order has this item outstanding (qty remaining 1, 1 order) —
    // below the batch threshold, so it must render as a singles card.
    assert.equal(batches.length, 0, 'a single ticket alone never meets the 2-order batch threshold');

    const singleD = singles.find((s) => (s.orderId || s.order?._id) === orderD._id.toString());
    assert.ok(singleD, 'order D should have a singles card');

    assert.equal(singleD.items.length, 1, 'one outstanding line for Cappuccino');
    assert.equal(singleD.items[0].quantity, 1, 'outstanding quantity must be the remaining 1, not the original 2');

    assert.equal(singleD.madeItems.length, 1, 'one made line for Cappuccino');
    assert.equal(singleD.madeItems[0].quantity, 1, 'made quantity must be honest (1 made), not "2" or a fabricated fraction string');
  });
});
