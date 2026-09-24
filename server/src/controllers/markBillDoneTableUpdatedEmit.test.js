// markBillDone already tells the customer PWA a session closed
// (`session:closed` on the /customer namespace). It never told STAFF —
// no staff-facing socket event fired at all on settle, so TableMapPage and
// SpotMapPage had no way to react to a settle except by polling. This
// mirrors the `table:updated` emit already used elsewhere (order.controller.js
// on table assignment, table.controller.js's transferSession on merge/transfer).
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, Order, Restaurant, Table, TableSession, markBillDone;

describe('markBillDone emits table:updated to the staff room on settle', () => {
  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Order = (await import('../models/Order.js')).default;
    Restaurant = (await import('../models/Restaurant.js')).default;
    Table = (await import('../models/Table.js')).default;
    TableSession = (await import('../models/TableSession.js')).default;
    ({ markBillDone } = await import('./table.controller.js'));
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });
  beforeEach(async () => {
    await Promise.all([
      Order.deleteMany({}), Restaurant.deleteMany({}),
      Table.deleteMany({}), TableSession.deleteMany({}),
    ]);
  });

  function res() {
    return {
      code: 200, body: null,
      status(c) { this.code = c; return this; },
      json(b) { this.body = b; return this; },
    };
  }

  function mockIo() {
    const emitted = [];
    return {
      emitted,
      to(room) {
        return { emit: (event, payload) => emitted.push({ room, event, payload }) };
      },
      of() {
        return { to: () => ({ emit: () => {} }) };
      },
    };
  }

  async function seed() {
    const r = await Restaurant.create({
      name: 'Kathiyawadi',
      owner: { name: 'O', email: `o${Math.random().toString(36).slice(2)}@x.com`, phone: '9999999999', passwordHash: 'h' },
      settings: { printerType: 'none' },
    });
    const t = await Table.create({ restaurantId: r._id, tableNumber: 7, qrToken: `k-${Date.now()}` });
    const s = await TableSession.create({ restaurantId: r._id, tableId: t._id, endedAt: null });
    const o = await Order.create({
      restaurantId: r._id, tableId: t._id, sessionId: s._id, orderType: 'dine_in',
      orderNumber: 'ORD-1', status: 'served',
      items: [{ name: 'Sev Tameta', quantity: 1, price: 180 }], subtotal: 180, total: 180,
    });
    return { r, t, s, o };
  }

  test('settle emits table:updated with the tableId on the restaurant room', async () => {
    const { r, t } = await seed();
    const io = mockIo();
    const req = {
      params: { restaurantId: r._id.toString(), tableId: t._id.toString() },
      body: { paymentSplits: [{ method: 'cash', amount: 180 }] },
      user: { id: r._id.toString(), restaurantId: r._id.toString() },
      app: { get: () => io },
    };
    const out = res();
    await markBillDone(req, out, (e) => { if (e) throw e; });
    assert.equal(out.code, 200, JSON.stringify(out.body));
    await out.settleSideEffects;

    const tableUpdated = io.emitted.find((e) => e.event === 'table:updated');
    assert.ok(tableUpdated, 'expected a table:updated emit — none was fired');
    assert.equal(tableUpdated.room, `restaurant:${r._id}`);
    assert.equal(tableUpdated.payload.tableId, t._id.toString());
  });
});
