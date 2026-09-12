/**
 * Jalaram Kathiyawadi, 2026-09-10 ~19:34-20:47 IST: a network hiccup made a
 * handful of PrintJob writes fail for every routed printer on a punch.
 * printOrderKOT is deliberately silent on that path (kot.service.js: "On
 * failure: logs, no schema mutation, no throw — caller's flow is never
 * blocked") — correct, an order must never fail to save over a printer
 * problem. But "never blocked" became "zero trace anywhere": the order saved
 * as normal, kotPrints stayed empty, no PrintJob doc existed, and nobody
 * found out until the kitchen never made the food. 4 tables that night.
 *
 * This asserts the caller-visible half of the fix: when every routed KOT
 * print genuinely fails (not skipped — disabled/no_printer/no_items are
 * legitimate no-ops and must NOT trip this), createManualOrder's response
 * carries kotPrintFailed: true so the punching screen can tell the captain
 * immediately, while the order itself still saves and the 201 still fires.
 */
import { test, before, after, beforeEach, describe, mock } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('createManualOrder — kotPrintFailed surfaced to the caller', () => {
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

    const express = (await import('express')).default;
    app = express();
    app.use(express.json());
    app.post(
      '/test/:restaurantId/orders/manual',
      (req, _res, next) => {
        req.user = { id: 'test-owner', role: 'owner', restaurantId: req.params.restaurantId };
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

  async function seed() {
    const restaurant = await Restaurant.create({
      name: 'Kot Fail Cafe',
      slug: 'kot-fail-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8),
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
    const menuItem = await MenuItem.create({
      restaurantId: restaurant._id,
      name: 'Fafda',
      price: 60,
      isAvailable: true,
      category: 'Snacks',
    });
    const table = await Table.create({
      restaurantId: restaurant._id,
      tableNumber: 1,
      tableType: 'dine_in',
      isActive: true,
      qrToken: 'dinein_kotfail_' + Date.now(),
    });
    return { restaurant, menuItem, table };
  }

  test('every KOT print genuinely failing: order still saves (201), no PrintJob, response flags kotPrintFailed', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, menuItem, table } = await seed();

    const createSpy = mock.method(PrintJob, 'create', async () => {
      throw new Error('simulated transient write failure');
    });
    try {
      const res = await supertest(app)
        .post(`/test/${restaurant._id}/orders/manual`)
        .send({
          orderType: 'dine_in',
          tableId: table._id.toString(),
          items: [{ menuItemId: menuItem._id.toString(), quantity: 1 }],
        });

      assert.equal(res.status, 201, `punch must still succeed even though the KOT print failed: ${JSON.stringify(res.body)}`);
      assert.equal(res.body.kotPrintFailed, true, 'response must flag that the kitchen ticket did not print');

      const order = await Order.findById(res.body._id).lean();
      assert.ok(order, 'the order itself must still be saved');
      assert.equal((order.kotPrints || []).length, 0, 'no kotPrints entry — the print genuinely never went out');

      const jobs = await PrintJob.find({ restaurantId: restaurant._id });
      assert.equal(jobs.length, 0, 'no PrintJob doc — every attempt failed before any doc was created');
    } finally {
      createSpy.mock.restore();
    }
  });

  test('normal punch (no injected failure): kotPrintFailed is absent, not just false', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, menuItem, table } = await seed();

    const res = await supertest(app)
      .post(`/test/${restaurant._id}/orders/manual`)
      .send({
        orderType: 'dine_in',
        tableId: table._id.toString(),
        items: [{ menuItemId: menuItem._id.toString(), quantity: 1 }],
      });

    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.kotPrintFailed, undefined, 'a healthy punch must not carry the warning field at all');

    const jobs = await PrintJob.find({ restaurantId: restaurant._id, type: 'kot' });
    assert.equal(jobs.length, 1, 'the KOT should have printed normally');
  });

  test('skipKot:true — no failure flag even though no KOT was attempted (intentional skip, not a failure)', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, menuItem, table } = await seed();

    const res = await supertest(app)
      .post(`/test/${restaurant._id}/orders/manual`)
      .send({
        orderType: 'dine_in',
        tableId: table._id.toString(),
        items: [{ menuItemId: menuItem._id.toString(), quantity: 1 }],
        skipKot: true,
      });

    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.kotPrintFailed, undefined, 'a deliberate skip must not be reported as a failure');
  });
});
