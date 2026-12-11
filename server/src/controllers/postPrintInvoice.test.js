import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

/**
 * postPrintInvoice — smoke test for agent-mode gate removal.
 *
 * Setting up a full active session (Table → TableSession → Orders) is heavy.
 * The test therefore calls with an empty tableId so buildInvoiceBuffer returns
 * null → 404 "No active session".  What we're asserting is that the function
 * does NOT return 400 "printer not configured" for an agent-mode restaurant —
 * i.e. the legacy printerType === 'lan' gate is gone.
 *
 * If this test ever returns 400 it means the gate is still in place.
 */
describe('postPrintInvoice — legacy gate removal', () => {
  let mongoServer, Restaurant, postPrintInvoice;

  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    ({ postPrintInvoice } = await import('./table.controller.js'));
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await Restaurant.deleteMany({});
  });

  function mockRes() {
    return {
      statusCode: 200,
      _json: null,
      status(code) { this.statusCode = code; return this; },
      json(payload) { this._json = payload; return this; },
    };
  }

  test('agent mode → does not 400 on printer-not-configured (reaches session lookup → 404)', async () => {
    const r = await Restaurant.create({
      name: 'Resto',
      slug: 'resto-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
      orderType: 'dine_in',
      owner: { name: 'O', email: `o${Date.now()}@x.com`, phone: '9999999999', passwordHash: 'h' },
      plan: { tier: 'growth', isActive: true },
      settings: { printerType: 'agent' },
    });

    const fakeTableId = new mongoose.Types.ObjectId().toString();
    const req = {
      params: { restaurantId: r._id.toString(), tableId: fakeTableId },
      user: { restaurantId: r._id.toString() },
      query: {},
    };
    const res = mockRes();
    await postPrintInvoice(req, res, (err) => { throw err; });

    // The important assertion: agent mode must NOT produce 400 "printer not configured"
    assert.notEqual(res.statusCode, 400, `Got 400 — legacy lan gate may still be present. Error: ${JSON.stringify(res._json)}`);
    // With a non-existent tableId/session, we expect 404
    assert.equal(res.statusCode, 404);
  });
});

/**
 * The manual "print invoice" action is a counter action, same as the manual
 * Print/Reprint button on the orders list (printOrderEscpos.js) — see
 * printAreaRouting.test.js. It is deliberately NOT area-routed: the original
 * bill already printed at the table's area automatically via settle
 * (markBillDone, still area-routed — see markBillDoneAreaPrinter.test.js).
 */
describe('postPrintInvoice — manual invoice print always goes to the counter', () => {
  let mongoServer, Order, Restaurant, Table, TableSession, PrintJob, postPrintInvoiceLive;

  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Order = (await import('../models/Order.js')).default;
    Restaurant = (await import('../models/Restaurant.js')).default;
    Table = (await import('../models/Table.js')).default;
    TableSession = (await import('../models/TableSession.js')).default;
    PrintJob = (await import('../models/PrintJob.js')).default;
    ({ postPrintInvoice: postPrintInvoiceLive } = await import('./table.controller.js'));
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });
  beforeEach(async () => {
    await Promise.all([
      Order.deleteMany({}), Restaurant.deleteMany({}),
      Table.deleteMany({}), TableSession.deleteMany({}), PrintJob.deleteMany({}),
    ]);
  });

  test('an AC Hall table\'s manual invoice print goes to the counter key, not the area\'s printer', async () => {
    const r = await Restaurant.create({
      name: 'Kathiyawadi',
      owner: { name: 'O', email: `o${Math.random().toString(36).slice(2)}@x.com`, phone: '9999999999', passwordHash: 'h' },
      flags: { areaPrinterRouting: true },
      settings: {
        printerType: 'agent', gstRatePercent: 0,
        serviceAreas: [{ name: 'AC Hall 1', billPrinterKey: 'area-ac-hall-1', kotFallbackKey: 'area-ac-hall-1' }],
      },
    });
    const t = await Table.create({
      restaurantId: r._id, tableNumber: 7, floorOrWing: 'AC Hall 1', qrToken: `k-${Date.now()}`,
    });
    const s = await TableSession.create({ restaurantId: r._id, tableId: t._id, endedAt: null });
    await Order.create({
      restaurantId: r._id, tableId: t._id, sessionId: s._id, orderType: 'dine_in',
      orderNumber: 'ORD-1', status: 'served',
      items: [{ name: 'Sev Tameta', quantity: 1, price: 180 }], subtotal: 180, total: 180,
    });

    const req = {
      params: { restaurantId: r._id.toString(), tableId: t._id.toString() },
      user: { restaurantId: r._id.toString() },
      query: {},
    };
    const res = { statusCode: 200, json(p) { this._json = p; return this; } };
    await postPrintInvoiceLive(req, res, (err) => { throw err; });

    const jobs = await PrintJob.find({ restaurantId: r._id, type: 'invoice' }).lean();
    assert.deepEqual(jobs.map((j) => j.printerKey), ['bill'],
      'a manual invoice print must go to the counter, not the table\'s service-area printer');
  });
});
