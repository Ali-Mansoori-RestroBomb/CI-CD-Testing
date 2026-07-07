/**
 * dineInSettleDiscount — integration test for markBillDone (dine-in bill settle).
 *
 * Verifies the Orders-page fix for dine-in: a session-level manual discount is
 * distributed across the session's rounds so each order.total is the DISCOUNTED
 * share and order.discountAmount records its part. Without this, the Orders list
 * and order drawer (which read order.total / order.discountAmount, not the
 * session) show the gross total with "-₹0" discount.
 *
 * Run:
 *   cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod \
 *   node --test --test-timeout=60000 src/controllers/dineInSettleDiscount.test.js
 */
import { describe, test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('dineInSettleDiscount (markBillDone)', () => {
  let mongoServer, app, Restaurant, Table, TableSession, Order;

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());

    Restaurant = (await import('../models/Restaurant.js')).default;
    Table = (await import('../models/Table.js')).default;
    TableSession = (await import('../models/TableSession.js')).default;
    Order = (await import('../models/Order.js')).default;
    await Order.init();

    const { markBillDone } = await import('./table.controller.js');

    app = express();
    app.use(express.json());

    function stubAuth(req, _res, next) {
      req.user = { id: new mongoose.Types.ObjectId().toString(), name: 'Owner', role: 'owner', restaurantId: req.params.restaurantId };
      next();
    }
    app.post('/test/:restaurantId/tables/:tableId/bill-done', stubAuth, markBillDone);
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await Promise.all([
      Restaurant.deleteMany({}),
      Table.deleteMany({}),
      TableSession.deleteMany({}),
      Order.deleteMany({}),
    ]);
  });

  /** Seed a restaurant + table + open session (with a 10% manual discount) + two rounds. */
  async function seed() {
    const restaurant = await Restaurant.create({
      name: 'Dine Discount Cafe',
      slug: 'dine-disc-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8),
      orderType: 'dine_in',
      owner: { name: 'Owner', email: 'o-' + Math.random().toString(36).slice(2) + '@x.com', phone: '0000000000', passwordHash: 'h' },
      plan: { tier: 'starter', isActive: true },
      settings: { gstRatePercent: 0 },
    });
    const table = await Table.create({
      restaurantId: restaurant._id,
      tableNumber: 2,
      qrToken: 'qr-' + Math.random().toString(36).slice(2),
    });
    const session = await TableSession.create({
      restaurantId: restaurant._id,
      tableId: table._id,
      startedAt: new Date(),
      // Discount already applied via the /discount endpoint before settle.
      // The session stores the label in presetName (there is no `name` field).
      manualDiscount: { presetName: '10% off', discountType: 'percentage', value: 10 },
    });
    const mkOrder = (price) => Order.create({
      restaurantId: restaurant._id,
      tableId: table._id,
      sessionId: session._id,
      orderType: 'dine_in',
      status: 'served',
      items: [{ name: 'Item', price, quantity: 1 }],
      subtotal: price,
      total: price,
    });
    const orderA = await mkOrder(100);
    const orderB = await mkOrder(300);
    return { restaurant, table, session, orderA, orderB };
  }

  test('10% session discount distributes discounted totals across both rounds', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, table, orderA, orderB } = await seed();

    // Subtotal 400, 10% off = 40 discount, grandTotal 360 (gst 0).
    const res = await supertest(app)
      .post(`/test/${restaurant._id}/tables/${table._id}/bill-done`)
      .send({ paymentMethod: 'cash' });

    assert.equal(res.status, 200, `expected 200, got ${res.status}: ${JSON.stringify(res.body)}`);

    const a = await Order.findById(orderA._id).lean();
    const b = await Order.findById(orderB._id).lean();

    // Per-round net totals sum to the session grandTotal 360.
    assert.equal((a.total || 0) + (b.total || 0), 360, 'round totals should sum to discounted 360');
    // Discount shares sum to 40 and are proportional to subtotal (100:300 → 10:30).
    assert.equal((a.discountAmount || 0) + (b.discountAmount || 0), 40, 'discount shares should sum to 40');
    assert.equal(a.total, 90, 'round A (₹100) → ₹90 net');
    assert.equal(b.total, 270, 'round B (₹300) → ₹270 net');
    assert.equal(a.discountAmount, 10, 'round A discount share ₹10');
    assert.equal(b.discountAmount, 30, 'round B discount share ₹30');

    // Discount label is stamped so the order drawer shows it (not "-₹0").
    assert.equal(a.manualDiscount?.name, '10% off', 'discount label stamped on round A');
    assert.equal(b.manualDiscount?.amount, 30, 'stamped manualDiscount.amount matches the share');
  });
});
