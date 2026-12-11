// POST /:rid/tables/:tableId/bill-printed — records that a bill slip was printed
// so the spot-map tile can show "Bill printed". See spec §7.3.
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, Restaurant, Table, TableSession, markBillPrinted;

describe('markBillPrinted', () => {
  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    Table = (await import('../models/Table.js')).default;
    TableSession = (await import('../models/TableSession.js')).default;
    ({ markBillPrinted } = await import('./table.controller.js'));
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });
  beforeEach(async () => {
    await Promise.all([Restaurant.deleteMany({}), Table.deleteMany({}), TableSession.deleteMany({})]);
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
      to(room) { return { emit: (event, payload) => emitted.push({ room, event, payload }) }; },
      of() { return { to: () => ({ emit: () => {} }) }; },
    };
  }

  async function seed({ flags } = {}) {
    const r = await Restaurant.create({
      name: 'Kathiyawadi',
      owner: { name: 'O', email: `o${Math.random().toString(36).slice(2)}@x.com`, phone: '9999999999', passwordHash: 'h' },
      settings: { printerType: 'none' },
      ...(flags ? { flags } : {}),
    });
    const t = await Table.create({ restaurantId: r._id, tableNumber: 7, qrToken: `k-${Math.random()}` });
    return { r, t };
  }

  async function call(r, tableId, io = mockIo()) {
    const req = {
      params: { restaurantId: r._id.toString(), tableId: tableId.toString() },
      body: {},
      user: { id: r._id.toString(), restaurantId: r._id.toString() },
      app: { get: () => io },
    };
    const out = res();
    await markBillPrinted(req, out, (e) => { if (e) throw e; });
    return { out, io };
  }

  test('stamps billPrintedAt on the open session and returns stamped: true', async () => {
    const { r, t } = await seed();
    const s = await TableSession.create({ restaurantId: r._id, tableId: t._id, endedAt: null });
    const { out } = await call(r, t._id);
    assert.equal(out.code, 200);
    assert.deepEqual(out.body, { ok: true, stamped: true });
    const fresh = await TableSession.findById(s._id).lean();
    assert.ok(fresh.billPrintedAt instanceof Date);
  });

  test('returns stamped: false and writes nothing when the table has no open session', async () => {
    const { r, t } = await seed();
    const closed = await TableSession.create({ restaurantId: r._id, tableId: t._id, endedAt: new Date() });
    const { out, io } = await call(r, t._id);
    assert.equal(out.code, 200);
    assert.deepEqual(out.body, { ok: true, stamped: false });
    assert.equal((await TableSession.findById(closed._id).lean()).billPrintedAt, undefined);
    assert.equal(io.emitted.length, 0);
  });

  test('returns stamped: false when the session payment.status is already paid', async () => {
    const { r, t } = await seed();
    const s = await TableSession.create({
      restaurantId: r._id, tableId: t._id, endedAt: null, payment: { status: 'paid' },
    });
    const { out, io } = await call(r, t._id);
    assert.deepEqual(out.body, { ok: true, stamped: false });
    assert.equal((await TableSession.findById(s._id).lean()).billPrintedAt, undefined);
    assert.equal(io.emitted.length, 0);
  });

  test('finds the session through mergedTableIds when called with a linked child table', async () => {
    const { r, t } = await seed();
    const child = await Table.create({ restaurantId: r._id, tableNumber: 8, qrToken: `k-${Math.random()}` });
    const s = await TableSession.create({
      restaurantId: r._id, tableId: t._id, mergedTableIds: [child._id], endedAt: null,
    });
    const { out } = await call(r, child._id);
    assert.deepEqual(out.body, { ok: true, stamped: true });
    assert.ok((await TableSession.findById(s._id).lean()).billPrintedAt instanceof Date);
  });

  test('merged table with a stray empty child session: the parent session is stamped', async () => {
    const { r, t } = await seed();
    const child = await Table.create({ restaurantId: r._id, tableNumber: 8, qrToken: `k-${Math.random()}` });
    const parent = await TableSession.create({
      restaurantId: r._id, tableId: t._id, mergedTableIds: [child._id], endedAt: null,
    });
    const stray = await TableSession.create({ restaurantId: r._id, tableId: child._id, endedAt: null });
    const { out } = await call(r, child._id);
    assert.deepEqual(out.body, { ok: true, stamped: true });
    assert.ok((await TableSession.findById(parent._id).lean()).billPrintedAt instanceof Date);
    assert.ok((await TableSession.findById(stray._id).lean()).billPrintedAt instanceof Date);
  });

  test('moves billPrintedAt forward on a second print', async () => {
    const { r, t } = await seed();
    const old = new Date(Date.now() - 60_000);
    const s = await TableSession.create({ restaurantId: r._id, tableId: t._id, endedAt: null, billPrintedAt: old });
    const { out } = await call(r, t._id);
    assert.deepEqual(out.body, { ok: true, stamped: true });
    const fresh = await TableSession.findById(s._id).lean();
    assert.ok(fresh.billPrintedAt.getTime() > old.getTime());
  });

  test('emits table:updated through the io passed on req.app', async () => {
    const { r, t } = await seed();
    await TableSession.create({ restaurantId: r._id, tableId: t._id, endedAt: null });
    const { io } = await call(r, t._id);
    const ev = io.emitted.find((e) => e.event === 'table:updated');
    assert.ok(ev, 'expected a table:updated emit');
    assert.equal(ev.room, `restaurant:${r._id}`);
    assert.equal(ev.payload.tableId, t._id.toString());
  });

  test('stamps even when flags.tableBillStates is off', async () => {
    const { r, t } = await seed({ flags: { tableBillStates: false } });
    const s = await TableSession.create({ restaurantId: r._id, tableId: t._id, endedAt: null });
    const { out } = await call(r, t._id);
    assert.deepEqual(out.body, { ok: true, stamped: true });
    assert.ok((await TableSession.findById(s._id).lean()).billPrintedAt instanceof Date);
  });
});
