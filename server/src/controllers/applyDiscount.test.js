/**
 * applyDiscountPreset — integration test
 *
 * Verifies that POST /:rid/tables/:tableId/discount sets session.manualDiscount
 * in the exact shape computeSessionBill reads, so a subsequent getTableBill
 * returns the correct manualDiscountAmount and grandTotal.
 *
 * Run:
 *   cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod \
 *   node --test --test-timeout=60000 src/controllers/applyDiscount.test.js
 */

import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('applyDiscountPreset', () => {
  let mongoServer, app, Restaurant, Table, TableSession, Order;

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());

    Restaurant = (await import('../models/Restaurant.js')).default;
    Table = (await import('../models/Table.js')).default;
    TableSession = (await import('../models/TableSession.js')).default;
    Order = (await import('../models/Order.js')).default;

    const { applyDiscountPreset, getTableBill } = await import('./table.controller.js');
    await Order.init();

    app = express();
    app.use(express.json());

    const testOwnerId = new mongoose.Types.ObjectId().toString();

    // Stub auth — inject req.user inside each route
    function stubAuth(req, _res, next) {
      req.user = {
        id: testOwnerId,
        role: 'owner',
        restaurantId: req.params.restaurantId,
      };
      next();
    }

    app.post(
      '/test/:restaurantId/tables/:tableId/discount',
      stubAuth,
      applyDiscountPreset
    );
    app.get(
      '/test/:restaurantId/tables/:tableId/bill',
      stubAuth,
      getTableBill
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
      TableSession.deleteMany({}),
      Order.deleteMany({}),
    ]);
  });

  /** Seed: one restaurant + table + open session + one ₹260 order */
  async function seed() {
    const restaurant = await Restaurant.create({
      name: 'Discount Test Cafe',
      slug: 'discount-test-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8),
      orderType: 'delivery',
      owner: {
        name: 'Owner',
        email: 'owner-' + Math.random().toString(36).slice(2) + '@x.com',
        phone: '0000000000',
        passwordHash: 'h',
      },
      plan: { tier: 'starter', isActive: true },
      settings: { gstRatePercent: 0 },
    });
    const table = await Table.create({
      restaurantId: restaurant._id,
      tableNumber: 1,
      qrToken: 'qr-' + Math.random().toString(36).slice(2),
    });
    const session = await TableSession.create({
      restaurantId: restaurant._id,
      tableId: table._id,
      startedAt: new Date(),
    });
    const order = await Order.create({
      restaurantId: restaurant._id,
      tableId: table._id,
      sessionId: session._id,
      orderType: 'dine_in',
      status: 'served',
      items: [{ name: 'Pasta', price: 260, quantity: 1 }],
      subtotal: 260,
      total: 260,
      externalVendor: 'swiggy',
      externalOrderId: 'disc-1-' + Math.random().toString(36).slice(2),
    });
    return { restaurant, table, session, order };
  }

  test('10% discount with maxAmount 100 on ₹260 order → manualDiscountAmount 26, grandTotal 234', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, table } = await seed();

    // Apply preset: 10% with maxAmount 100 (26 < 100, so no capping)
    const applyRes = await supertest(app)
      .post(`/test/${restaurant._id}/tables/${table._id}/discount`)
      .send({ name: '10% Loyalty', type: 'percent', value: 10, maxAmount: 100 });

    assert.equal(
      applyRes.status,
      200,
      `applyDiscount expected 200, got ${applyRes.status}: ${JSON.stringify(applyRes.body)}`
    );
    assert.equal(applyRes.body.success, true);

    // Now call getTableBill and verify the bill reflects the discount
    const billRes = await supertest(app)
      .get(`/test/${restaurant._id}/tables/${table._id}/bill`);

    assert.equal(
      billRes.status,
      200,
      `getTableBill expected 200, got ${billRes.status}: ${JSON.stringify(billRes.body)}`
    );

    const breakdown = billRes.body.billBreakdown;
    assert.ok(breakdown, 'billBreakdown should be present in the response');
    assert.equal(
      breakdown.manualDiscountAmount,
      26,
      `expected manualDiscountAmount 26, got ${breakdown.manualDiscountAmount}`
    );
    assert.equal(
      breakdown.grandTotal,
      234,
      `expected grandTotal 234, got ${breakdown.grandTotal}`
    );
  });

  test('maxAmount clamps: 50% on ₹260 (=130) capped to maxAmount 100 → 100 discount, grandTotal 160', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, table } = await seed();

    const applyRes = await supertest(app)
      .post(`/test/${restaurant._id}/tables/${table._id}/discount`)
      .send({ name: 'Half Off', type: 'percent', value: 50, maxAmount: 100 });

    assert.equal(applyRes.status, 200);

    const billRes = await supertest(app)
      .get(`/test/${restaurant._id}/tables/${table._id}/bill`);

    assert.equal(billRes.status, 200);
    const breakdown = billRes.body.billBreakdown;
    assert.equal(breakdown.manualDiscountAmount, 100);
    assert.equal(breakdown.grandTotal, 160);
  });

  test('flat discount: 40 flat on ₹260 → manualDiscountAmount 40, grandTotal 220', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, table } = await seed();

    const applyRes = await supertest(app)
      .post(`/test/${restaurant._id}/tables/${table._id}/discount`)
      .send({ name: 'Staff Flat', type: 'flat', value: 40 });

    assert.equal(applyRes.status, 200);

    const billRes = await supertest(app)
      .get(`/test/${restaurant._id}/tables/${table._id}/bill`);

    assert.equal(billRes.status, 200);
    const breakdown = billRes.body.billBreakdown;
    assert.equal(breakdown.manualDiscountAmount, 40);
    assert.equal(breakdown.grandTotal, 220);
  });

  test('invalid type → 400', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, table } = await seed();

    const res = await supertest(app)
      .post(`/test/${restaurant._id}/tables/${table._id}/discount`)
      .send({ name: 'Bad', type: 'unknown', value: 10 });

    assert.equal(res.status, 400);
    assert.ok(res.body.error);
  });

  test('percent > 100 → 400', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, table } = await seed();

    const res = await supertest(app)
      .post(`/test/${restaurant._id}/tables/${table._id}/discount`)
      .send({ name: 'Big', type: 'percent', value: 110 });

    assert.equal(res.status, 400);
    assert.match(res.body.error || '', /100/);
  });

  test('no open session → 404', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, table, session } = await seed();
    // Close the session
    await TableSession.findByIdAndUpdate(session._id, { endedAt: new Date() });

    const res = await supertest(app)
      .post(`/test/${restaurant._id}/tables/${table._id}/discount`)
      .send({ name: 'X', type: 'flat', value: 10 });

    assert.equal(res.status, 404);
  });
});
