/**
 * settleClosesOrder — settling a takeaway or delivery order takes it off the
 * kitchen board.
 *
 * A counter order settles without its status ever moving, so it sits on the
 * pickup board until someone taps Done. Miss that once and it stays for hours
 * (Benne Podi's ORD-0445 sat five hours, paid, still 'received').
 *
 * Takeaway and delivery are the flows where settle means "the customer has the
 * food". A direct counter punch is NOT — at prepay outlets the money is taken
 * before the food is made, so closing there would empty the kitchen board early.
 * Dine-in is untouched: markBillDone already serves the session's orders.
 *
 * Gated by flags.settleClosesOrder, off by default.
 *
 * Run:
 *   cd server && MONGOMS_ARCH=arm64 \
 *   node --test --test-timeout=60000 src/controllers/settleClosesOrder.test.js
 */
import { describe, test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';

describe('settleCounterOrder — closing the order on settle', () => {
  let mongoServer, app, Restaurant, Order, restaurantId;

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
    app.post('/test/:restaurantId/orders/:orderId/settle', (req, _res, next) => {
      req.user = { id: new mongoose.Types.ObjectId().toString(), name: 'Owner', role: 'owner', restaurantId: req.params.restaurantId };
      next();
    }, settleCounterOrder);
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  async function seedRestaurant({ settleClosesOrder }) {
    const r = await Restaurant.create({
      name: 'Test Cafe',
      slug: `test-cafe-${Date.now()}-${Math.floor(process.hrtime()[1] / 1000)}`,
      owner: { name: 'O', email: `o${Date.now()}@t.com`, phone: '9000000000', passwordHash: 'x' },
      flags: { settleClosesOrder },
    });
    restaurantId = r._id.toString();
    return r;
  }

  async function seedOrder(fields) {
    return Order.create({
      restaurantId,
      orderNumber: `ORD-${Math.floor(Math.random() * 1e6)}`,
      status: 'received',
      items: [{ name: 'Filter Coffee', price: 100, quantity: 1 }],
      subtotal: 100,
      total: 100,
      ...fields,
    });
  }

  async function settle(orderId) {
    return request(app)
      .post(`/test/${restaurantId}/orders/${orderId}/settle`)
      .send({ paymentMethod: 'cash', print: false });
  }

  beforeEach(async () => { await Order.deleteMany({}); });

  describe('with the flag ON', () => {
    before(async () => { await seedRestaurant({ settleClosesOrder: true }); });

    test('a takeaway order is served by settling — it leaves the kitchen board', async () => {
      const order = await seedOrder({ orderType: 'counter', tableType: 'counter', isTakeaway: true });
      const res = await settle(order._id);
      assert.equal(res.status, 200);

      const fresh = await Order.findById(order._id).lean();
      assert.equal(fresh.status, 'served');
      assert.ok(fresh.servedAt, 'servedAt is stamped');
      assert.equal(fresh.payment.status, 'paid');
    });

    test('a delivery order is marked delivered by settling', async () => {
      const order = await seedOrder({ orderType: 'delivery', status: 'out_for_delivery' });
      const res = await settle(order._id);
      assert.equal(res.status, 200);

      const fresh = await Order.findById(order._id).lean();
      assert.equal(fresh.status, 'delivered');
    });

    test('a DIRECT counter punch keeps cooking — settle only takes the money', async () => {
      const order = await seedOrder({ orderType: 'counter', tableType: 'counter', isTakeaway: false });
      const res = await settle(order._id);
      assert.equal(res.status, 200);

      const fresh = await Order.findById(order._id).lean();
      assert.equal(fresh.status, 'received', 'still on the board for the Done tap');
      assert.equal(fresh.payment.status, 'paid');
    });

    test('a cancelled order is not resurrected as served', async () => {
      const order = await seedOrder({ orderType: 'counter', isTakeaway: true, status: 'cancelled' });
      await settle(order._id);

      const fresh = await Order.findById(order._id).lean();
      assert.equal(fresh.status, 'cancelled');
    });

    test('an already-served takeaway order keeps its original servedAt', async () => {
      const servedAt = new Date('2026-08-01T10:00:00Z');
      const order = await seedOrder({ orderType: 'counter', isTakeaway: true, status: 'served', servedAt });
      await settle(order._id);

      const fresh = await Order.findById(order._id).lean();
      assert.equal(fresh.status, 'served');
      assert.equal(fresh.servedAt.toISOString(), servedAt.toISOString());
    });
  });

  describe('with the flag OFF (default)', () => {
    before(async () => { await seedRestaurant({ settleClosesOrder: false }); });

    test('a takeaway order stays on the board exactly as it does today', async () => {
      const order = await seedOrder({ orderType: 'counter', tableType: 'counter', isTakeaway: true });
      const res = await settle(order._id);
      assert.equal(res.status, 200);

      const fresh = await Order.findById(order._id).lean();
      assert.equal(fresh.status, 'received');
      assert.equal(fresh.payment.status, 'paid');
    });
  });
});
