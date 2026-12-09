import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

// Integration test: verifies that charges on orders are threaded through the
// bill/invoice render path. Regression for the bug where Order.select() omitted
// `charges roundOff`, so computeSessionBill saw empty o.charges[] and
// billSummary.charges was never set — causing renderers to silently skip charges.

describe('billCharges integration — charges reach billSummary and getTableBill', () => {
  let mongoServer, app, Restaurant, Table, TableSession, Order, buildInvoiceBuffer, getTableBill;

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    Table = (await import('../models/Table.js')).default;
    TableSession = (await import('../models/TableSession.js')).default;
    Order = (await import('../models/Order.js')).default;
    ({ buildInvoiceBuffer, getTableBill } = await import('./table.controller.js'));
    await Order.init();

    app = express();
    app.use(express.json());
    app.get(
      '/test/:restaurantId/tables/:tableId/bill',
      (req, _res, next) => {
        req.user = {
          id: 'test-owner',
          role: 'owner',
          restaurantId: req.params.restaurantId,
        };
        next();
      },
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

  async function seed() {
    const restaurant = await Restaurant.create({
      name: 'Charge Test Cafe',
      slug: 'charge-test-cafe-' + Math.random().toString(36).slice(2),
      orderType: 'dine_in',
      owner: {
        name: 'Owner',
        email: 'owner-charges-' + Math.random().toString(36).slice(2) + '@x.com',
        phone: '0000000001',
        passwordHash: 'h',
      },
      plan: { tier: 'starter', isActive: true },
      settings: { gstRatePercent: 0 },
    });
    const table = await Table.create({
      restaurantId: restaurant._id,
      tableNumber: 1,
      qrToken: 'qr-charge-' + Math.random().toString(36).slice(2),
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
      items: [{ name: 'Coffee', price: 80, quantity: 1 }],
      subtotal: 80,
      total: 90,
      charges: [{ name: 'Container', amount: 10, source: 'preset' }],
      externalVendor: 'swiggy',
      externalOrderId: 'charge-fixture-' + Math.random().toString(36).slice(2),
    });
    return { restaurant, table, session, order };
  }

  test('buildInvoiceBuffer: billSummary.charges contains the order charge and chargesTotal is 10', async () => {
    const { restaurant, table } = await seed();
    const result = await buildInvoiceBuffer(restaurant._id, table._id, null, null, {
      allocateInvoiceNumber: false,
    });
    assert.ok(result, 'buildInvoiceBuffer must return a result');
    const { billSummary } = result;
    assert.ok(Array.isArray(billSummary.charges), 'billSummary.charges must be an array');
    assert.equal(billSummary.charges.length, 1, 'one charge expected');
    assert.equal(billSummary.charges[0].name, 'Container', 'charge name must be Container');
    assert.equal(billSummary.charges[0].amount, 10, 'charge amount must be 10');
    assert.equal(billSummary.chargesTotal, 10, 'chargesTotal must be 10');
  });

  test('getTableBill: billBreakdown.charges contains the order charge and chargesTotal is 10', async () => {
    const { restaurant, table } = await seed();
    const { default: supertest } = await import('supertest');
    const res = await supertest(app)
      .get(`/test/${restaurant._id}/tables/${table._id}/bill`);
    assert.equal(res.status, 200, 'getTableBill must return 200');
    const { billBreakdown } = res.body;
    assert.ok(billBreakdown, 'billBreakdown must be present in response');
    assert.ok(Array.isArray(billBreakdown.charges), 'billBreakdown.charges must be an array');
    assert.equal(billBreakdown.charges.length, 1, 'one charge expected');
    assert.equal(billBreakdown.charges[0].name, 'Container', 'charge name must be Container');
    assert.equal(billBreakdown.charges[0].amount, 10, 'charge amount must be 10');
    assert.equal(billBreakdown.chargesTotal, 10, 'chargesTotal must be 10');
  });
});
