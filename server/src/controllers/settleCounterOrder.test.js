/**
 * settleCounterOrder test suite
 *
 * TDD: write test first (RED), then implement (GREEN).
 *
 * Strategy: use printerType='agent' so printOrderReceipt attempts to queue
 * a PrintJob doc. Assert on:
 *   - Order.payment.status === 'paid'
 *   - Order.paymentMethod (top-level)
 *   - PrintJob.type === 'receipt' queued
 *   - Order.payment.split populated when paymentSplits supplied
 *   - 409 for non-counter orders
 *   - 409 for already-paid counter orders
 */
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('settleCounterOrder', () => {
  let mongoServer, app, Restaurant, Order, PrintJob;

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());

    Restaurant = (await import('../models/Restaurant.js')).default;
    Order = (await import('../models/Order.js')).default;
    PrintJob = (await import('../models/PrintJob.js')).default;

    const { settleCounterOrder } = await import('./order.controller.js');
    await Order.init();
    await PrintJob.init();

    app = express();
    app.use(express.json());
    app.post(
      '/test/:restaurantId/orders/:orderId/settle',
      (req, _res, next) => {
        req.user = {
          id: 'test-owner',
          role: 'owner',
          restaurantId: req.params.restaurantId,
        };
        req.app.set('io', null);
        next();
      },
      settleCounterOrder
    );
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await Promise.all([
      Restaurant.deleteMany({}),
      Order.deleteMany({}),
      PrintJob.deleteMany({}),
    ]);
  });

  /**
   * Seed a restaurant with printerType='agent' and an unpaid counter order.
   */
  async function seed({ orderType = 'counter', paymentStatus = null } = {}) {
    const restaurant = await Restaurant.create({
      name: 'Settle Test Cafe',
      slug: 'settle-test-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8),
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
      },
    });

    const orderDoc = {
      restaurantId: restaurant._id,
      orderType,
      status: 'received',
      tableType: orderType === 'counter' ? 'counter' : 'dine_in',
      items: [
        {
          name: 'Chai',
          price: 30,
          quantity: 2,
          originalPrice: 30,
        },
      ],
      // charges is an array of extra line items (e.g. GST, packaging).
      // Leave it empty; computeSessionBill derives totals from items.
      charges: [],
    };

    if (paymentStatus === 'paid') {
      orderDoc.payment = {
        status: 'paid',
        method: 'cash',
        paidAt: new Date(),
        amount: 63,
      };
      orderDoc.paymentMethod = 'cash';
    }

    const order = await Order.create(orderDoc);
    return { restaurant, order };
  }

  // ---------------------------------------------------------------------------
  // Case 1: settle with paymentMethod:'upi' — paid + receipt printed
  // ---------------------------------------------------------------------------
  test('settleCounterOrder (paymentMethod:upi): order paid, receipt printed', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, order } = await seed();

    const res = await supertest(app)
      .post(`/test/${restaurant._id}/orders/${order._id}/settle`)
      .send({ paymentMethod: 'upi' });

    assert.equal(res.status, 200, `expected 200, got ${res.status}: ${JSON.stringify(res.body)}`);

    const saved = await Order.findById(order._id).lean();
    assert.ok(saved, 'order should exist');
    assert.equal(saved.payment?.status, 'paid', 'payment.status should be paid');
    assert.equal(saved.payment?.method, 'manual', 'payment.method maps upi -> manual');
    assert.ok(saved.payment?.paidAt, 'payment.paidAt should be set');
    assert.ok(typeof saved.payment?.amount === 'number' && saved.payment.amount > 0, 'payment.amount should be positive');
    assert.equal(saved.paymentMethod, 'upi', 'top-level paymentMethod should be upi');

    const receiptJobs = await PrintJob.find({ restaurantId: restaurant._id, type: 'receipt' });
    assert.equal(receiptJobs.length, 1, 'one receipt PrintJob should be queued');
  });

  // ---------------------------------------------------------------------------
  // Case 2: settle with paymentSplits — split recorded on order
  // ---------------------------------------------------------------------------
  test('settleCounterOrder with paymentSplits: payment.split recorded', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, order } = await seed();

    const res = await supertest(app)
      .post(`/test/${restaurant._id}/orders/${order._id}/settle`)
      .send({
        paymentSplits: [
          { method: 'cash', amount: 40 },
          { method: 'upi', amount: 23 },
        ],
      });

    assert.equal(res.status, 200, `expected 200, got ${res.status}: ${JSON.stringify(res.body)}`);

    const saved = await Order.findById(order._id).lean();
    assert.ok(saved, 'order should exist');
    assert.equal(saved.payment?.status, 'paid', 'payment.status should be paid');
    assert.ok(Array.isArray(saved.payment?.split) && saved.payment.split.length === 2, 'payment.split should have 2 entries');

    const methods = saved.payment.split.map((s) => s.method).sort();
    assert.deepEqual(methods, ['cash', 'upi'], 'split methods should be cash and upi');
  });

  // ---------------------------------------------------------------------------
  // Case 3: dine_in order → 409
  // ---------------------------------------------------------------------------
  test('settleCounterOrder with dine_in order: 409', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, order } = await seed({ orderType: 'dine_in' });

    const res = await supertest(app)
      .post(`/test/${restaurant._id}/orders/${order._id}/settle`)
      .send({ paymentMethod: 'cash' });

    assert.equal(res.status, 409, `expected 409, got ${res.status}: ${JSON.stringify(res.body)}`);
    assert.ok(res.body?.error, 'error message should be present');
  });

  // ---------------------------------------------------------------------------
  // Case 4: already-paid counter order → 409
  // ---------------------------------------------------------------------------
  test('settleCounterOrder on already-paid order: 409', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, order } = await seed({ paymentStatus: 'paid' });

    const res = await supertest(app)
      .post(`/test/${restaurant._id}/orders/${order._id}/settle`)
      .send({ paymentMethod: 'cash' });

    assert.equal(res.status, 409, `expected 409, got ${res.status}: ${JSON.stringify(res.body)}`);
    assert.match(res.body?.error ?? '', /already settled/i, 'error should mention already settled');
  });

  // ---------------------------------------------------------------------------
  // Case 5: missing order → 404
  // ---------------------------------------------------------------------------

  // ---------------------------------------------------------------------------
  // Case 6: settle with manualDiscount — discounted amount recorded
  // ---------------------------------------------------------------------------
  test('settleCounterOrder with manualDiscount (10% off): amount is discounted grandTotal', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, order } = await seed();

    // Order has 2x Chai @ 30 = 60 subtotal + 5% GST = 63 raw grandTotal.
    // With 10% percentage discount applied before GST: 60 * 0.9 = 54, GST 5% = 56.7
    // The exact discounted amount depends on computeSessionBill internals.
    // We just assert it is strictly less than the undiscounted grandTotal (63).
    const res = await supertest(app)
      .post(`/test/${restaurant._id}/orders/${order._id}/settle`)
      .send({
        paymentMethod: 'cash',
        manualDiscount: { name: '10% off', type: 'percentage', value: 10 },
      });

    assert.equal(res.status, 200, `expected 200, got ${res.status}: ${JSON.stringify(res.body)}`);

    const saved = await Order.findById(order._id).lean();
    assert.ok(saved, 'order should exist');
    assert.equal(saved.payment?.status, 'paid', 'payment.status should be paid');

    // Discount must reduce the charged amount below the undiscounted total (63).
    assert.ok(
      typeof saved.payment?.amount === 'number' && saved.payment.amount < 63,
      `payment.amount (${saved.payment?.amount}) should be less than undiscounted 63`
    );

    // manualDiscount must be persisted on the order.
    assert.ok(saved.manualDiscount, 'order.manualDiscount should be persisted');
    assert.equal(saved.manualDiscount.name, '10% off', 'discount name should be preserved');
    assert.equal(saved.manualDiscount.value, 10, 'discount value should be 10');

    // order.total (read by the Orders list, drawer, and analytics) must be the
    // DISCOUNTED grandTotal — not the gross total. This is the Orders-page fix.
    assert.equal(saved.total, saved.payment.amount, 'order.total should equal the discounted grandTotal');
    assert.ok(saved.total < 63, `order.total (${saved.total}) should be the discounted total, not gross 63`);

    // The ₹ discount is recorded on the order for display + reporting.
    assert.ok(saved.discountAmount > 0, 'order.discountAmount should be > 0');
    assert.equal(saved.manualDiscount.amount, saved.discountAmount, 'manualDiscount.amount should match the recorded discount');
  });

  test('settleCounterOrder with non-existent orderId: 404', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant } = await seed();
    const fakeId = new mongoose.Types.ObjectId();

    const res = await supertest(app)
      .post(`/test/${restaurant._id}/orders/${fakeId}/settle`)
      .send({ paymentMethod: 'cash' });

    assert.equal(res.status, 404, `expected 404, got ${res.status}: ${JSON.stringify(res.body)}`);
  });
});
