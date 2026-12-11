/**
 * markBillDone split + auto-print test.
 * Asserts:
 *  1. TableSession.payment.split persisted with correct methods/amounts.
 *  2. A PrintJob document is queued after successful settle.
 * TDD RED phase: run before implementing auto-print in markBillDone.
 */
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

// The invoice build + PrintJob queue is now a deferred (post-response) side-effect, so
// poll briefly for it instead of reading once immediately after the HTTP response.
async function waitForPrintJobs(PrintJob, restaurantId, minCount = 1, timeoutMs = 4000) {
  let jobs = [];
  for (let waited = 0; waited < timeoutMs; waited += 50) {
    jobs = await PrintJob.find({ restaurantId }).lean();
    if (jobs.length >= minCount) return jobs;
    await new Promise((r) => setTimeout(r, 50));
  }
  return jobs;
}

describe('markBillDone split payment + auto-print', () => {
  let mongoServer, app, Restaurant, Table, TableSession, Order, PrintJob;

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    Table = (await import('../models/Table.js')).default;
    TableSession = (await import('../models/TableSession.js')).default;
    Order = (await import('../models/Order.js')).default;
    PrintJob = (await import('../models/PrintJob.js')).default;
    const { markBillDone } = await import('./table.controller.js');
    await Order.init();
    await PrintJob.init();
    app = express();
    app.use(express.json());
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
      PrintJob.deleteMany({}),
    ]);
  });

  /**
   * Seed Restaurant + Table + open TableSession + 2 dine-in Orders.
   * Grand total = 100 (5% GST on 100 subtotal — computeSessionBill rounds to 105).
   * We use no GST for simplicity so grandTotal = exact subtotal sum.
   */
  async function seed({ gstRatePercent = 0 } = {}) {
    const restaurant = await Restaurant.create({
      name: 'Split Print Cafe',
      slug: 'split-print-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8),
      orderType: 'delivery',
      owner: {
        name: 'Owner',
        email: 'owner-sp-' + Math.random().toString(36).slice(2) + '@x.com',
        phone: '0000000000',
        passwordHash: 'h',
      },
      plan: { tier: 'starter', isActive: true },
      settings: { gstRatePercent, printerType: 'agent' },
    });
    const table = await Table.create({
      restaurantId: restaurant._id,
      tableNumber: 1,
      qrToken: 'qr-sp-' + Math.random().toString(36).slice(2),
    });
    const session = await TableSession.create({
      restaurantId: restaurant._id,
      tableId: table._id,
      startedAt: new Date(),
    });
    // Two orders: subtotal 100 + 80 = 180, no GST => grandTotal 180
    const o1 = await Order.create({
      restaurantId: restaurant._id,
      tableId: table._id,
      sessionId: session._id,
      orderType: 'dine_in',
      status: 'served',
      items: [{ name: 'Tea', price: 50, quantity: 2 }],
      subtotal: 100,
      total: 100,
      externalVendor: 'swiggy',
      externalOrderId: 'sp-fixture-1-' + Math.random().toString(36).slice(2),
    });
    const o2 = await Order.create({
      restaurantId: restaurant._id,
      tableId: table._id,
      sessionId: session._id,
      orderType: 'dine_in',
      status: 'served',
      items: [{ name: 'Coffee', price: 80, quantity: 1 }],
      subtotal: 80,
      total: 80,
      externalVendor: 'swiggy',
      externalOrderId: 'sp-fixture-2-' + Math.random().toString(36).slice(2),
    });
    return { restaurant, table, session, orders: [o1, o2], grandTotal: 180 };
  }

  test('split payment persists to TableSession and a PrintJob is queued', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, table, session, grandTotal } = await seed();

    // grandTotal = 180; split into cash 80 + upi 100
    const res = await supertest(app)
      .post(`/test/${restaurant._id}/tables/${table._id}/bill-done`)
      .send({
        paymentSplits: [
          { method: 'cash', amount: 80 },
          { method: 'upi', amount: 100 },
        ],
      });

    assert.equal(res.status, 200, `expected 200, got ${res.status}: ${JSON.stringify(res.body)}`);
    assert.equal(res.body.success, true);

    // 1. TableSession.payment.split must be persisted
    const reloadedSession = await TableSession.findById(session._id).lean();
    assert.ok(reloadedSession.endedAt, 'session should be closed');
    assert.equal(reloadedSession.payment.status, 'paid');
    assert.ok(Array.isArray(reloadedSession.payment.split), 'split should be an array');
    assert.equal(reloadedSession.payment.split.length, 2, 'should have 2 split entries');

    const cashRow = reloadedSession.payment.split.find((r) => r.method === 'cash');
    const upiRow = reloadedSession.payment.split.find((r) => r.method === 'upi');
    assert.ok(cashRow, 'cash split row should exist');
    assert.ok(upiRow, 'upi split row should exist');
    assert.equal(cashRow.amount, 80, 'cash amount should be 80');
    assert.equal(upiRow.amount, 100, 'upi amount should be 100');

    // 2. Order.payment.split must be stamped on all non-cancelled session orders
    const sessionOrders = await Order.find({ sessionId: session._id }).lean();
    assert.ok(sessionOrders.length > 0, 'should have at least one order in session');
    for (const ord of sessionOrders) {
      assert.ok(
        Array.isArray(ord.payment?.split),
        `order ${ord._id} should have payment.split array`
      );
      assert.equal(
        ord.payment.split.length,
        2,
        `order ${ord._id} payment.split should have 2 entries`
      );
      const ordCash = ord.payment.split.find((r) => r.method === 'cash');
      const ordUpi = ord.payment.split.find((r) => r.method === 'upi');
      assert.ok(ordCash, `order ${ord._id}: cash split entry missing`);
      assert.ok(ordUpi, `order ${ord._id}: upi split entry missing`);
      assert.equal(ordCash.amount, 80, `order ${ord._id}: cash amount should be 80`);
      assert.equal(ordUpi.amount, 100, `order ${ord._id}: upi amount should be 100`);
    }

    // 3. A PrintJob must be queued for this restaurant (auto-print on settle — deferred).
    const printJobs = await waitForPrintJobs(PrintJob, restaurant._id);
    assert.ok(printJobs.length >= 1, `expected at least 1 PrintJob, got ${printJobs.length}`);
    const invoiceJob = printJobs.find((j) => j.type === 'invoice' || j.printerKey === 'bill');
    assert.ok(invoiceJob, 'a bill/invoice PrintJob should have been queued');
    assert.equal(invoiceJob.status, 'pending', 'PrintJob should start in pending state');
  });

  test('split amounts not summing to grand total → 400, no print job', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, table } = await seed();

    const res = await supertest(app)
      .post(`/test/${restaurant._id}/tables/${table._id}/bill-done`)
      .send({
        paymentSplits: [
          { method: 'cash', amount: 50 },
          { method: 'upi', amount: 50 }, // total 100, but grand total is 180
        ],
      });

    assert.equal(res.status, 400, `expected 400, got ${res.status}: ${JSON.stringify(res.body)}`);
    assert.match(res.body.error || '', /Split amounts/);

    // No print job should have been queued (settle was rejected)
    const printJobs = await PrintJob.find({ restaurantId: restaurant._id }).lean();
    assert.equal(printJobs.length, 0, 'no PrintJob should be queued on failed settle');
  });

  test('single payment method (no splits) → session closed, PrintJob queued', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, table, session } = await seed();

    const res = await supertest(app)
      .post(`/test/${restaurant._id}/tables/${table._id}/bill-done`)
      .send({ paymentMethod: 'cash' });

    assert.equal(res.status, 200, `expected 200, got ${res.status}: ${JSON.stringify(res.body)}`);

    const reloadedSession = await TableSession.findById(session._id).lean();
    assert.ok(reloadedSession.endedAt, 'session should be closed');
    assert.equal(reloadedSession.payment.status, 'paid');

    // Auto-print queued (deferred after the response)
    const printJobs = await waitForPrintJobs(PrintJob, restaurant._id);
    assert.ok(printJobs.length >= 1, `expected at least 1 PrintJob, got ${printJobs.length}`);
  });

  test('printer disabled (printerType=none) → settle still succeeds', async () => {
    // printerType='none' causes markBillDone to skip the queuePrintJob call
    // entirely (the printerType guard short-circuits before the try/catch).
    // This test asserts that settle completes with 200 and the session is
    // closed when printing is disabled — it does NOT exercise the catch branch.
    const { default: supertest } = await import('supertest');

    // Override: printerType='none' means queuePrintJob is NOT called (no-op path)
    const restaurant = await Restaurant.create({
      name: 'No Printer Cafe',
      slug: 'no-printer-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8),
      orderType: 'delivery',
      owner: {
        name: 'Owner',
        email: 'no-printer-' + Math.random().toString(36).slice(2) + '@x.com',
        phone: '0000000000',
        passwordHash: 'h',
      },
      plan: { tier: 'starter', isActive: true },
      settings: { gstRatePercent: 0, printerType: 'none' },
    });
    const table = await Table.create({
      restaurantId: restaurant._id,
      tableNumber: 1,
      qrToken: 'qr-np-' + Math.random().toString(36).slice(2),
    });
    const session = await TableSession.create({
      restaurantId: restaurant._id,
      tableId: table._id,
      startedAt: new Date(),
    });
    await Order.create({
      restaurantId: restaurant._id,
      tableId: table._id,
      sessionId: session._id,
      orderType: 'dine_in',
      status: 'served',
      items: [{ name: 'Bun', price: 30, quantity: 1 }],
      subtotal: 30,
      total: 30,
      externalVendor: 'swiggy',
      externalOrderId: 'no-printer-' + Math.random().toString(36).slice(2),
    });

    const res = await supertest(app)
      .post(`/test/${restaurant._id}/tables/${table._id}/bill-done`)
      .send({ paymentMethod: 'cash' });

    // Must succeed regardless of printer config
    assert.equal(res.status, 200, `expected 200, got ${res.status}: ${JSON.stringify(res.body)}`);

    const reloadedSession = await TableSession.findById(session._id).lean();
    assert.ok(reloadedSession.endedAt, 'session should be closed even when printer is disabled');
  });
});
