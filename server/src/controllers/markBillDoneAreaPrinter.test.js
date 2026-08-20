/**
 * The settle auto-print in markBillDone is the FOURTH bill call site (#service
 * area printing). Unlike the other three (postPrintInvoice, the raw ESC/POS
 * endpoint, and the test-print in restaurant.controller.js — all deliberately
 * exempt, see areaPrinters.js), this one is the customer's actual bill on
 * "Settle & print", and it hardcoded printerKey: 'bill' instead of resolving
 * the table's service area. For an AC Hall table that means the AC Hall's
 * customer bill prints at the main counter instead.
 */
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, Order, Restaurant, Table, TableSession, PrintJob, markBillDone;

const AREAS = [
  { name: 'AC Hall 1', billPrinterKey: 'area-ac-hall-1', kotFallbackKey: 'area-ac-hall-1' },
  { name: 'Main counter' },
];

describe('markBillDone settle auto-print follows the service area', () => {
  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Order = (await import('../models/Order.js')).default;
    Restaurant = (await import('../models/Restaurant.js')).default;
    Table = (await import('../models/Table.js')).default;
    TableSession = (await import('../models/TableSession.js')).default;
    PrintJob = (await import('../models/PrintJob.js')).default;
    ({ markBillDone } = await import('./table.controller.js'));
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });
  beforeEach(async () => {
    await Promise.all([
      Order.deleteMany({}), Restaurant.deleteMany({}),
      Table.deleteMany({}), TableSession.deleteMany({}), PrintJob.deleteMany({}),
    ]);
  });

  function res() {
    return {
      code: 200, body: null,
      status(c) { this.code = c; return this; },
      json(b) { this.body = b; return this; },
    };
  }

  async function seed({ areaRoutingOn = true, floorOrWing = 'AC Hall 1' } = {}) {
    const r = await Restaurant.create({
      name: 'Kathiyawadi',
      owner: { name: 'O', email: `o${Math.random().toString(36).slice(2)}@x.com`, phone: '9999999999', passwordHash: 'h' },
      flags: { areaPrinterRouting: areaRoutingOn },
      settings: { printerType: 'agent', gstRatePercent: 0, serviceAreas: AREAS },
    });
    const t = await Table.create({
      restaurantId: r._id, tableNumber: 7, floorOrWing, qrToken: `k-${Date.now()}`,
    });
    const s = await TableSession.create({ restaurantId: r._id, tableId: t._id, endedAt: null });
    const o = await Order.create({
      restaurantId: r._id, tableId: t._id, sessionId: s._id, orderType: 'dine_in',
      orderNumber: 'ORD-1', status: 'served',
      items: [{ name: 'Sev Tameta', quantity: 1, price: 180 }], subtotal: 180, total: 180,
    });
    return { r, t, s, o };
  }

  const reqFor = (r, t) => ({
    params: { restaurantId: r._id.toString(), tableId: t._id.toString() },
    body: { paymentSplits: [{ method: 'cash', amount: 180 }] },
    user: { id: r._id.toString(), restaurantId: r._id.toString() },
    app: { get: () => null },
  });

  test('the settle bill for an AC Hall table queues on the area\'s printer, not the global one', async () => {
    const { r, t } = await seed({ areaRoutingOn: true, floorOrWing: 'AC Hall 1' });
    const out = res();
    await markBillDone(reqFor(r, t), out, (e) => { if (e) throw e; });
    assert.equal(out.code, 200, JSON.stringify(out.body));
    await out.settleSideEffects;

    const jobs = await PrintJob.find({ restaurantId: r._id, type: 'invoice' }).lean();
    assert.deepEqual(jobs.map((j) => j.printerKey).sort(), ['area-ac-hall-1'],
      'the settle auto-print must resolve the bill printer from the table\'s service area');
  });

  test('with the flag off, the settle bill still goes to the global printer', async () => {
    const { r, t } = await seed({ areaRoutingOn: false, floorOrWing: 'AC Hall 1' });
    const out = res();
    await markBillDone(reqFor(r, t), out, (e) => { if (e) throw e; });
    assert.equal(out.code, 200, JSON.stringify(out.body));
    await out.settleSideEffects;

    const jobs = await PrintJob.find({ restaurantId: r._id, type: 'invoice' }).lean();
    assert.deepEqual(jobs.map((j) => j.printerKey).sort(), ['bill']);
  });

  test('a table with no configured area still bills on the global printer', async () => {
    const { r, t } = await seed({ areaRoutingOn: true, floorOrWing: 'Patio (unconfigured)' });
    const out = res();
    await markBillDone(reqFor(r, t), out, (e) => { if (e) throw e; });
    assert.equal(out.code, 200, JSON.stringify(out.body));
    await out.settleSideEffects;

    const jobs = await PrintJob.find({ restaurantId: r._id, type: 'invoice' }).lean();
    assert.deepEqual(jobs.map((j) => j.printerKey).sort(), ['bill']);
  });
});
