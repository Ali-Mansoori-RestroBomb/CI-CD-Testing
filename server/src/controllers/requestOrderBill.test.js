/**
 * requestOrderBill test suite ("Send Bill" — Fast POS bill-on-request)
 *
 * The cashier taps Send Bill on an unpaid counter/takeaway order once the diner
 * asks for it: the bill prints (same template Settle already uses) and the order
 * is stamped billRequestedAt so it surfaces in the "awaiting payment" list until
 * someone actually settles it. Gated behind settings.fastPos.billOnRequest — off
 * by default, so every other restaurant is unaffected.
 *
 * TDD: written first (RED), then implemented (GREEN). Mirrors
 * settleCounterOrder.test.js's harness.
 */
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('requestOrderBill', () => {
  let mongoServer, app, Restaurant, Order, PrintJob;

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());

    Restaurant = (await import('../models/Restaurant.js')).default;
    Order = (await import('../models/Order.js')).default;
    PrintJob = (await import('../models/PrintJob.js')).default;

    const { requestOrderBill } = await import('./order.controller.js');
    await Order.init();
    await PrintJob.init();

    app = express();
    app.use(express.json());
    app.post(
      '/test/:restaurantId/orders/:orderId/request-bill',
      (req, _res, next) => {
        req.user = { id: 'test-owner', role: 'owner', restaurantId: req.params.restaurantId };
        req.app.set('io', null);
        next();
      },
      requestOrderBill
    );
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await Promise.all([Restaurant.deleteMany({}), Order.deleteMany({}), PrintJob.deleteMany({})]);
  });

  async function seed({ orderType = 'counter', paymentStatus = null, billOnRequest = true } = {}) {
    const restaurant = await Restaurant.create({
      name: 'Bill Test Cafe',
      slug: 'bill-test-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8),
      orderType: 'delivery',
      owner: {
        name: 'Owner', email: 'owner-' + Math.random().toString(36).slice(2) + '@x.com',
        phone: '0000000000', passwordHash: 'h',
      },
      plan: { tier: 'growth', isActive: true },
      settings: {
        gstRatePercent: 5, timezone: 'Asia/Kolkata', printerType: 'agent',
        kot: { enabled: true },
        fastPos: { billOnRequest },
      },
    });

    const orderDoc = {
      restaurantId: restaurant._id,
      orderType,
      status: 'served',
      tableType: orderType === 'counter' ? 'counter' : 'dine_in',
      items: [{ name: 'Chai', price: 30, quantity: 2, originalPrice: 30 }],
      charges: [],
    };
    if (paymentStatus === 'paid') {
      orderDoc.payment = { status: 'paid', method: 'cash', paidAt: new Date(), amount: 63 };
      orderDoc.paymentMethod = 'cash';
    }
    const order = await Order.create(orderDoc);
    return { restaurant, order };
  }

  test('stamps billRequestedAt and prints the bill', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, order } = await seed();

    const res = await supertest(app).post(`/test/${restaurant._id}/orders/${order._id}/request-bill`).send({});
    assert.equal(res.status, 200, `expected 200, got ${res.status}: ${JSON.stringify(res.body)}`);
    assert.ok(res.body.billRequestedAt, 'response should carry billRequestedAt');

    const saved = await Order.findById(order._id).lean();
    assert.ok(saved.billRequestedAt, 'order.billRequestedAt should be set');
    assert.notEqual(saved.payment?.status, 'paid', 'sending the bill must not itself settle the order');

    const receiptJobs = await PrintJob.find({ restaurantId: restaurant._id, type: 'receipt' });
    assert.equal(receiptJobs.length, 1, 'the bill should print, same as settle does');
  });

  test('tapping it again re-prints but keeps the original timestamp', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, order } = await seed();

    const first = await supertest(app).post(`/test/${restaurant._id}/orders/${order._id}/request-bill`).send({});
    const firstStamp = first.body.billRequestedAt;

    const second = await supertest(app).post(`/test/${restaurant._id}/orders/${order._id}/request-bill`).send({});
    assert.equal(second.status, 200);
    assert.equal(second.body.billRequestedAt, firstStamp, 'a re-tap must not move the original request time');

    const receiptJobs = await PrintJob.find({ restaurantId: restaurant._id, type: 'receipt' });
    assert.equal(receiptJobs.length, 2, 'a re-tap reprints — the cashier taps it again when the paper ran out');
  });

  test('404 when the setting is off — restaurants that never asked for this are unaffected', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, order } = await seed({ billOnRequest: false });

    const res = await supertest(app).post(`/test/${restaurant._id}/orders/${order._id}/request-bill`).send({});
    assert.equal(res.status, 404);

    const saved = await Order.findById(order._id).lean();
    assert.equal(saved.billRequestedAt, undefined);
  });

  test('409 for a dine_in order — this is the counter/takeaway/delivery flow only', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, order } = await seed({ orderType: 'dine_in' });

    const res = await supertest(app).post(`/test/${restaurant._id}/orders/${order._id}/request-bill`).send({});
    assert.equal(res.status, 409);
  });

  test('409 for an order already settled', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, order } = await seed({ paymentStatus: 'paid' });

    const res = await supertest(app).post(`/test/${restaurant._id}/orders/${order._id}/request-bill`).send({});
    assert.equal(res.status, 409);
  });

  test('404 for an order in another restaurant', async () => {
    const { default: supertest } = await import('supertest');
    const { order } = await seed();
    const other = await Restaurant.create({
      name: 'Other', slug: 'bill-other-' + Date.now(),
      owner: { name: 'O', email: 'o-' + Math.random().toString(36).slice(2) + '@x.com', phone: '1', passwordHash: 'h' },
      plan: { tier: 'growth', isActive: true },
      settings: { fastPos: { billOnRequest: true } },
    });

    const res = await supertest(app).post(`/test/${other._id}/orders/${order._id}/request-bill`).send({});
    assert.equal(res.status, 404);
  });
});
