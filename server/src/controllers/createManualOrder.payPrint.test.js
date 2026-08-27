/**
 * createManualOrder pay-&-punch / KOT-only punch test suite
 *
 * Strategy: set restaurant printerType='agent' so both printOrderReceipt and
 * printOrderKOT attempt to queue PrintJob docs. We then assert on:
 *   - PrintJob.type === 'receipt'  → printOrderReceipt fired
 *   - PrintJob.type === 'kot'      → printOrderKOT fired
 *   - Order.kotPrints[]            → additional audit of KOT path
 *   - Order.payment.*              → payment-capture fields for pay-&-punch
 *
 * No module mocking required — service guard conditions handle the rest.
 */
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('createManualOrder — KOT-only punch + pay-&-punch', () => {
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

    const { createManualOrder } = await import('./order.controller.js');
    await Order.init();
    await PrintJob.init();

    app = express();
    app.use(express.json());
    app.post(
      '/test/:restaurantId/orders/manual',
      (req, _res, next) => {
        req.user = {
          id: 'test-owner',
          role: 'owner',
          restaurantId: req.params.restaurantId,
        };
        req.app.set('io', null);
        next();
      },
      createManualOrder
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
      MenuItem.deleteMany({}),
      Order.deleteMany({}),
      PrintJob.deleteMany({}),
    ]);
  });

  /**
   * Seed a restaurant with printerType='agent' and kot.enabled=true (defaults).
   * Returns { restaurant, menuItem }.
   */
  async function seed({ kotEnabled = true, printerType = 'agent' } = {}) {
    const restaurant = await Restaurant.create({
      name: 'Pay Print Cafe',
      slug: 'pay-print-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8),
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
        printerType,
        kot: { enabled: kotEnabled },
      },
    });
    const menuItem = await MenuItem.create({
      restaurantId: restaurant._id,
      name: 'Chai',
      price: 30,
      isAvailable: true,
      category: 'Beverages',
    });
    return { restaurant, menuItem };
  }

  // -------------------------------------------------------------------------
  // Case 1: plain counter punch — KOT only, no receipt, order unpaid
  // -------------------------------------------------------------------------
  test('plain counter punch: KOT printed, receipt NOT printed, order unpaid', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, menuItem } = await seed();

    const res = await supertest(app)
      .post(`/test/${restaurant._id}/orders/manual`)
      .send({
        orderType: 'counter',
        items: [{ menuItemId: menuItem._id.toString(), quantity: 1 }],
      });

    assert.equal(res.status, 201, `expected 201, got ${res.status}: ${JSON.stringify(res.body)}`);

    // KOT print job should exist
    const kotJobs = await PrintJob.find({ restaurantId: restaurant._id, type: 'kot' });
    assert.equal(kotJobs.length, 1, 'exactly one KOT PrintJob should be queued');

    // Receipt print job must NOT exist
    const receiptJobs = await PrintJob.find({ restaurantId: restaurant._id, type: 'receipt' });
    assert.equal(receiptJobs.length, 0, 'no receipt PrintJob on plain punch');

    // Order should not be marked paid
    const order = await Order.findById(res.body._id).lean();
    assert.ok(order, 'order should exist');
    assert.notEqual(order.payment?.status, 'paid', 'order should not be paid on plain punch');
  });

  // -------------------------------------------------------------------------
  // Case 2a: pay-&-punch with paymentMethod:'cash' — paid + receipt printed
  // -------------------------------------------------------------------------
  test('pay-&-punch (paymentMethod:cash): order paid, receipt printed', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, menuItem } = await seed();

    const res = await supertest(app)
      .post(`/test/${restaurant._id}/orders/manual`)
      .send({
        orderType: 'counter',
        items: [{ menuItemId: menuItem._id.toString(), quantity: 2 }],
        paymentMethod: 'cash',
      });

    assert.equal(res.status, 201, `expected 201, got ${res.status}: ${JSON.stringify(res.body)}`);

    const order = await Order.findById(res.body._id).lean();
    assert.ok(order, 'order should exist');
    assert.equal(order.payment?.status, 'paid', 'payment.status should be paid');
    assert.equal(order.payment?.method, 'cash', 'payment.method should be cash');
    assert.ok(order.payment?.paidAt, 'payment.paidAt should be set');
    assert.ok(typeof order.payment?.amount === 'number' && order.payment.amount > 0, 'payment.amount should be positive');
    assert.equal(order.paymentMethod, 'cash', 'top-level paymentMethod should be cash');

    // Receipt must be queued
    const receiptJobs = await PrintJob.find({ restaurantId: restaurant._id, type: 'receipt' });
    assert.equal(receiptJobs.length, 1, 'one receipt PrintJob on pay-&-punch');
  });

  // -------------------------------------------------------------------------
  // Case 2b: pay-&-punch with paymentSplits — split recorded on order
  // -------------------------------------------------------------------------
  test('pay-&-punch with paymentSplits: payment.split recorded', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, menuItem } = await seed();

    // 2 items x 30 = 60 base; with 5% GST total = 63 (rounded)
    // Split: 40 cash + 23 upi = 63
    const total = 63;
    const res = await supertest(app)
      .post(`/test/${restaurant._id}/orders/manual`)
      .send({
        orderType: 'counter',
        items: [{ menuItemId: menuItem._id.toString(), quantity: 2 }],
        paymentSplits: [
          { method: 'cash', amount: 40 },
          { method: 'upi', amount: total - 40 },
        ],
      });

    assert.equal(res.status, 201, `expected 201, got ${res.status}: ${JSON.stringify(res.body)}`);

    const order = await Order.findById(res.body._id).lean();
    assert.ok(order, 'order should exist');
    assert.equal(order.payment?.status, 'paid', 'payment.status should be paid');
    assert.ok(Array.isArray(order.payment?.split) && order.payment.split.length === 2, 'payment.split should have 2 entries');

    const methods = order.payment.split.map((s) => s.method).sort();
    assert.deepEqual(methods, ['cash', 'upi'], 'split methods should be cash and upi');
  });

  // -------------------------------------------------------------------------
  // Case 3: skipKot:true on counter — KOT NOT printed
  // -------------------------------------------------------------------------
  test('skipKot:true counter punch: KOT NOT printed', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, menuItem } = await seed();

    const res = await supertest(app)
      .post(`/test/${restaurant._id}/orders/manual`)
      .send({
        orderType: 'counter',
        items: [{ menuItemId: menuItem._id.toString(), quantity: 1 }],
        skipKot: true,
      });

    assert.equal(res.status, 201, `expected 201, got ${res.status}: ${JSON.stringify(res.body)}`);

    const kotJobs = await PrintJob.find({ restaurantId: restaurant._id, type: 'kot' });
    assert.equal(kotJobs.length, 0, 'no KOT PrintJob when skipKot is true');

    const receiptJobs = await PrintJob.find({ restaurantId: restaurant._id, type: 'receipt' });
    assert.equal(receiptJobs.length, 0, 'no receipt PrintJob (no payment supplied)');
  });

  // -------------------------------------------------------------------------
  // Case 4: dine-in punch (tableId, no payment) — KOT printed, no receipt
  // -------------------------------------------------------------------------
  test('dine-in punch (no payment): KOT printed, receipt NOT printed', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, menuItem } = await seed();

    // Create a dine-in table
    const table = await Table.create({
      restaurantId: restaurant._id,
      tableNumber: 1,
      tableType: 'dine_in',
      isActive: true,
      qrToken: 'dinein_test_' + Date.now(),
    });

    const res = await supertest(app)
      .post(`/test/${restaurant._id}/orders/manual`)
      .send({
        orderType: 'dine_in',
        tableId: table._id.toString(),
        items: [{ menuItemId: menuItem._id.toString(), quantity: 1 }],
      });

    assert.equal(res.status, 201, `expected 201, got ${res.status}: ${JSON.stringify(res.body)}`);

    const kotJobs = await PrintJob.find({ restaurantId: restaurant._id, type: 'kot' });
    assert.equal(kotJobs.length, 1, 'one KOT PrintJob on dine-in punch');

    const receiptJobs = await PrintJob.find({ restaurantId: restaurant._id, type: 'receipt' });
    assert.equal(receiptJobs.length, 0, 'no receipt on dine-in punch without payment');

    const order = await Order.findById(res.body._id).lean();
    assert.notEqual(order.payment?.status, 'paid', 'dine-in punch should not be marked paid');
  });

  // -------------------------------------------------------------------------
  // Case 5: skipKot on a TABLE punch — the flag used to be counter-only
  // -------------------------------------------------------------------------
  // `printKot` read skipKot inside the counter arm, so on a table punch
  // `!isCounter` short-circuited the clause true and the flag was never
  // consulted. A captain re-ringing something the kitchen was already making
  // had no way to stop a duplicate ticket.
  test('skipKot:true dine-in punch: KOT NOT printed', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, menuItem } = await seed();

    const table = await Table.create({
      restaurantId: restaurant._id,
      tableNumber: 2,
      tableType: 'dine_in',
      isActive: true,
      qrToken: 'dinein_skipkot_' + Date.now(),
    });

    const res = await supertest(app)
      .post(`/test/${restaurant._id}/orders/manual`)
      .send({
        orderType: 'dine_in',
        tableId: table._id.toString(),
        items: [{ menuItemId: menuItem._id.toString(), quantity: 1 }],
        skipKot: true,
      });

    assert.equal(res.status, 201, `expected 201, got ${res.status}: ${JSON.stringify(res.body)}`);

    const kotJobs = await PrintJob.find({ restaurantId: restaurant._id, type: 'kot' });
    assert.equal(kotJobs.length, 0, 'no KOT PrintJob when skipKot is true on a table order');

    // The order itself is unaffected — only the ticket is suppressed.
    const order = await Order.findById(res.body._id).lean();
    assert.equal(order.items.length, 1, 'the order is still placed in full');
  });
});
