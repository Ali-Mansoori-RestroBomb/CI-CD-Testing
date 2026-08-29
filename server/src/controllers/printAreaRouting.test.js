/**
 * The manual Print/Reprint button (POST /orders/print) used to follow
 * service-area routing, same as the automatic bill. In practice that meant a
 * staffer reprinting a lost or disputed bill from the counter had it land at
 * whichever hall printer the ORIGINAL bill was configured for — not at the
 * counter they were standing at. The original bill copy already printed
 * there automatically (printOrderReceipt / markBillDone); a manual reprint
 * is a counter action and now always lands at the counter printer, no
 * matter what area the order was placed in. Settle and the auto-print-on-
 * punch path are unaffected — they still resolve the real service area (see
 * markBillDoneAreaPrinter.test.js and areaPrinting.integration.test.js).
 */
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('POST /orders/print — manual reprint always goes to the counter', () => {
  let mongod, app, Restaurant, MenuItem, Order, PrintJob;
  let restaurantId;

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongod = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongod.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    MenuItem = (await import('../models/MenuItem.js')).default;
    Order = (await import('../models/Order.js')).default;
    PrintJob = (await import('../models/PrintJob.js')).default;
    await Order.init();
    const { printOrderEscpos } = await import('./order.controller.js');
    app = express();
    app.use(express.json());
    app.post('/o/:restaurantId/orders/print', (req, _res, next) => {
      req.user = { id: 'u1', role: 'owner', restaurantId: req.params.restaurantId };
      req.app.set('io', null);
      next();
    }, printOrderEscpos);
  });
  after(async () => { await mongoose.disconnect(); await mongod.stop(); });

  beforeEach(async () => {
    for (const c of Object.values(mongoose.connection.collections)) await c.deleteMany({});
    // Mirrors Jalaram's real config: four named areas, each with its own
    // billPrinterKey, Takeaway and "Main counter" sharing the counter's key.
    const r = await Restaurant.create({
      name: 'Jalaram-shaped test outlet', segment: 'restro', slug: 'jk-' + Date.now(),
      owner: { name: 'O', email: `o${Math.random()}@x.c`, phone: '1', passwordHash: 'h' },
      plan: { tier: 'growth', isActive: true },
      flags: { areaPrinterRouting: true },
      settings: {
        printerType: 'agent',
        serviceAreas: [
          { name: 'AC-1', billPrinterKey: 'area-ac-1', kotFallbackKey: 'area-ac-1' },
          { name: 'AC-2', billPrinterKey: 'area-ac-2', kotFallbackKey: 'area-ac-2' },
          { name: 'Non-AC', billPrinterKey: 'area-non-ac', kotFallbackKey: 'area-non-ac' },
          { name: 'Takeaway', billPrinterKey: 'area-main-counter', kotFallbackKey: 'area-main-counter' },
          { name: 'Main counter', billPrinterKey: 'area-main-counter', kotFallbackKey: 'area-main-counter' },
        ],
      },
    });
    restaurantId = r._id.toString();
  });

  async function seedOrder(serviceArea, orderType = 'dine_in') {
    return Order.create({
      restaurantId, orderType, tableType: orderType === 'dine_in' ? 'dine_in' : 'counter',
      status: 'served', orderNumber: 'ORD-' + Math.random().toString(36).slice(2, 7),
      serviceArea,
      items: [{ name: 'Fulka Roti Ghee', price: 24, quantity: 1 }],
      subtotal: 24, total: 25,
    });
  }

  test('an AC-1 bill reprint goes to the counter key, NOT area-ac-1', async () => {
    const { default: supertest } = await import('supertest');
    const order = await seedOrder('AC-1');
    const res = await supertest(app).post(`/o/${restaurantId}/orders/print`).send({ orderId: order._id.toString(), type: 'bill' });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const jobs = await PrintJob.find({ restaurantId }).lean();
    assert.equal(jobs.length, 1);
    assert.equal(jobs[0].printerKey, 'bill');
    assert.notEqual(jobs[0].printerKey, 'area-ac-1');
  });

  test('AC-2 and Non-AC reprints both land on the counter key, not their own areas', async () => {
    const { default: supertest } = await import('supertest');
    for (const area of ['AC-2', 'Non-AC']) {
      const order = await seedOrder(area);
      await supertest(app).post(`/o/${restaurantId}/orders/print`).send({ orderId: order._id.toString(), type: 'bill' });
    }
    const jobs = await PrintJob.find({ restaurantId }).lean();
    const byKey = jobs.map((j) => j.printerKey).sort();
    assert.deepEqual(byKey, ['bill', 'bill']);
  });

  test('a Takeaway bill reprint still goes to the counter key', async () => {
    const { default: supertest } = await import('supertest');
    const order = await seedOrder('Takeaway', 'counter');
    await supertest(app).post(`/o/${restaurantId}/orders/print`).send({ orderId: order._id.toString(), type: 'bill' });
    const job = await PrintJob.findOne({ restaurantId }).lean();
    assert.equal(job.printerKey, 'bill');
  });

  test('the plain "order" receipt copy is exempt too, not just type:bill', async () => {
    const { default: supertest } = await import('supertest');
    const order = await seedOrder('AC-1');
    await supertest(app).post(`/o/${restaurantId}/orders/print`).send({ orderId: order._id.toString(), type: 'order' });
    const job = await PrintJob.findOne({ restaurantId }).lean();
    assert.equal(job.printerKey, 'bill');
  });

  test('an order with no serviceArea also lands on the counter key', async () => {
    const { default: supertest } = await import('supertest');
    const order = await seedOrder(undefined, 'counter');
    await supertest(app).post(`/o/${restaurantId}/orders/print`).send({ orderId: order._id.toString(), type: 'bill' });
    const job = await PrintJob.findOne({ restaurantId }).lean();
    assert.equal(job.printerKey, 'bill');
  });

  test('with the routing flag off, reprint still lands on the counter key (unaffected either way)', async () => {
    const { default: supertest } = await import('supertest');
    await Restaurant.updateOne({ _id: restaurantId }, { $set: { 'flags.areaPrinterRouting': false } });
    const order = await seedOrder('AC-1');
    await supertest(app).post(`/o/${restaurantId}/orders/print`).send({ orderId: order._id.toString(), type: 'bill' });
    const job = await PrintJob.findOne({ restaurantId }).lean();
    assert.equal(job.printerKey, 'bill');
  });
});
