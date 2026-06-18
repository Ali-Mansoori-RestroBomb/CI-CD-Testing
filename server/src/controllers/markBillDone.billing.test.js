import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('markBillDone billing payload', () => {
  let mongoServer, app, Restaurant, Table, TableSession, Order;

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    Table = (await import('../models/Table.js')).default;
    TableSession = (await import('../models/TableSession.js')).default;
    Order = (await import('../models/Order.js')).default;
    const { markBillDone } = await import('./table.controller.js');
    // Ensure sparse compound index on Order is built before tests run so
    // index-collision behaviour is deterministic across the suite.
    await Order.init();
    app = express();
    app.use(express.json());
    // stub auth — markBillDone uses assertRestaurantMatch(req).
    // Note: top-level app.use middleware runs before route matching, so
    // req.params is empty here. Stamp req.user inside the route handler chain.
    app.post(
      '/test/:restaurantId/tables/:tableId/bill-done',
      (req, _res, next) => {
        req.user = {
          id: 'test-owner',
          role: 'owner',
          restaurantId: req.params.restaurantId,
        };
        next();
      },
      markBillDone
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

  /** Seed Restaurant + Table + open TableSession + 2 dine-in Orders. */
  async function seed() {
    const restaurant = await Restaurant.create({
      name: 'GST Test Cafe',
      slug: 'gst-test-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8),
      orderType: 'delivery',
      owner: {
        name: 'Owner',
        email: 'owner-' + Math.random().toString(36).slice(2) + '@x.com',
        phone: '0000000000',
        passwordHash: 'h',
      },
      plan: { tier: 'starter', isActive: true },
      settings: { gstRatePercent: 5 },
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
    const orderBase = {
      restaurantId: restaurant._id,
      tableId: table._id,
      sessionId: session._id,
      orderType: 'dine_in',
      status: 'served',
    };
    // Two dine-in orders. Give each a unique externalOrderId to dodge the
    // sparse {restaurantId, externalVendor, externalOrderId} unique index,
    // which Mongoose persists as null nulls and treats as collisions.
    const o1 = await Order.create({
      ...orderBase,
      items: [{ name: 'Tea', price: 50, quantity: 2 }],
      subtotal: 100,
      total: 105,
      externalVendor: 'swiggy',
      externalOrderId: 'fixture-1-' + Math.random().toString(36).slice(2),
    });
    const o2 = await Order.create({
      ...orderBase,
      items: [{ name: 'Coffee', price: 80, quantity: 1 }],
      subtotal: 80,
      total: 84,
      externalVendor: 'swiggy',
      externalOrderId: 'fixture-2-' + Math.random().toString(36).slice(2),
    });
    return { restaurant, table, session, orders: [o1, o2] };
  }

  test('valid B2B billing persists to all session orders', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, table, orders } = await seed();
    const res = await supertest(app)
      .post(`/test/${restaurant._id}/tables/${table._id}/bill-done`)
      .send({
        paymentMethod: 'cash',
        billing: { gstin: '27AAAPL1234C1Z9', legalName: 'Acme Pvt Ltd', isB2B: true },
      });
    assert.equal(res.status, 200, `expected 200, got ${res.status}: ${JSON.stringify(res.body)}`);
    for (const o of orders) {
      const reloaded = await Order.findById(o._id).lean();
      assert.equal(reloaded.billing.gstin, '27AAAPL1234C1Z9');
      assert.equal(reloaded.billing.legalName, 'Acme Pvt Ltd');
      assert.equal(reloaded.billing.isB2B, true);
    }
  });

  test('invalid GSTIN → 400', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, table } = await seed();
    const res = await supertest(app)
      .post(`/test/${restaurant._id}/tables/${table._id}/bill-done`)
      .send({
        paymentMethod: 'cash',
        billing: { gstin: 'INVALID', legalName: 'X', isB2B: true },
      });
    assert.equal(res.status, 400);
    assert.match(res.body.error || '', /GSTIN/);
  });

  test('no billing field → unchanged behaviour, B2C defaults', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, table, orders } = await seed();
    const res = await supertest(app)
      .post(`/test/${restaurant._id}/tables/${table._id}/bill-done`)
      .send({ paymentMethod: 'cash' });
    assert.equal(res.status, 200, `expected 200, got ${res.status}: ${JSON.stringify(res.body)}`);
    for (const o of orders) {
      const reloaded = await Order.findById(o._id).lean();
      assert.equal(reloaded.billing.isB2B, false);
      assert.equal(reloaded.billing.gstin, null);
      assert.equal(reloaded.billing.legalName, null);
    }
  });
});
