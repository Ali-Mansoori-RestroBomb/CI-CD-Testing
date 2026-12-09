import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

// Offline dine-in session lifecycle: create a spot round + settle, all offline, then replay.
describe('offline dine-in session replay (create round → settle)', () => {
  let mongod, Restaurant, MenuItem, Table, Order, TableSession, OfflineOpAudit, ctrl;
  before(async () => {
    mongod = await MongoMemoryServer.create();
    await mongoose.connect(mongod.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    MenuItem = (await import('../models/MenuItem.js')).default;
    Table = (await import('../models/Table.js')).default;
    Order = (await import('../models/Order.js')).default;
    TableSession = (await import('../models/TableSession.js')).default;
    OfflineOpAudit = (await import('../models/OfflineOpAudit.js')).default;
    ctrl = await import('./offline.controller.js');
  });
  after(async () => { await mongoose.disconnect(); await mongod.stop(); });
  beforeEach(async () => {
    await Promise.all([Restaurant, MenuItem, Table, Order, TableSession, OfflineOpAudit].map((M) => M.deleteMany({})));
  });

  const noopIo = { to: () => ({ emit() {} }), emit() {}, of: () => ({ to: () => ({ emit() {} }) }) };
  const res = () => ({ code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } });
  const req = (rid, body) => ({ user: { restaurantId: rid.toString(), id: new mongoose.Types.ObjectId().toString(), role: 'owner' }, body, app: { get: (k) => (k === 'io' ? noopIo : undefined) } });

  async function seed() {
    const r = await Restaurant.create({ name: 'Cafe', owner: { name: 'O', email: 'o@x.c', phone: '1', passwordHash: 'h' }, segment: 'cafe', settings: { timezone: 'Asia/Kolkata', printerType: 'none', kot: { enabled: false } } });
    const item = await MenuItem.create({ restaurantId: r._id, name: 'Latte', price: 100, category: 'D', isAvailable: true });
    const table = await Table.create({ restaurantId: r._id, tableNumber: 5, isActive: true });
    return { r, item, table };
  }

  test('create spot round + bill_done replays → order linked to session, session settled', async () => {
    const { r, item, table } = await seed();
    const t0 = new Date(Date.now() - 60000).toISOString();
    const t1 = new Date(Date.now() - 30000).toISOString();
    const ops = [
      {
        clientOpId: 'c1', opType: 'create_order', orderNumber: 'ORD-0501', tokenNumber: 501, deviceId: 'dev1', clientTs: t0,
        payload: { tableId: String(table._id), items: [{ menuItemId: String(item._id), quantity: 2, price: 100 }] },
      },
      {
        clientOpId: 's1', opType: 'bill_done', tableId: String(table._id), invoiceNumber: '000501', deviceId: 'dev1', clientTs: t1,
        payload: { paymentMethod: 'cash', print: false },
      },
    ];
    const rs = res();
    await ctrl.replayOps(req(r._id, { ops }), rs, (e) => { if (e) throw e; });
    assert.deepEqual(rs.body.results.map((x) => x.status), ['applied', 'applied'], JSON.stringify(rs.body.results));

    const order = await Order.findOne({ restaurantId: r._id, 'offline.clientOpId': 'c1' }).lean();
    assert.ok(order, 'order created');
    assert.ok(order.sessionId, 'order linked to a session');
    assert.equal(order.payment?.status, 'paid', 'order marked paid by settle');

    const session = await TableSession.findById(order.sessionId).lean();
    assert.ok(session.endedAt, 'session closed (endedAt set)');
    assert.equal(session.payment?.status, 'paid', 'session settled');
  });

  test('replaying the settle batch twice is idempotent (still one order, still settled once)', async () => {
    const { r, item, table } = await seed();
    const ops = [
      { clientOpId: 'c1', opType: 'create_order', orderNumber: 'ORD-0601', tokenNumber: 601, deviceId: 'd', clientTs: new Date(Date.now() - 60000).toISOString(),
        payload: { tableId: String(table._id), items: [{ menuItemId: String(item._id), quantity: 1, price: 100 }] } },
      { clientOpId: 's1', opType: 'bill_done', tableId: String(table._id), invoiceNumber: '000601', deviceId: 'd', clientTs: new Date(Date.now() - 30000).toISOString(),
        payload: { paymentMethod: 'cash', print: false } },
    ];
    await ctrl.replayOps(req(r._id, { ops }), res(), (e) => { if (e) throw e; });
    const rs2 = res();
    await ctrl.replayOps(req(r._id, { ops }), rs2, (e) => { if (e) throw e; });
    assert.ok(rs2.body.results.every((x) => x.status === 'duplicate'), JSON.stringify(rs2.body.results));
    assert.equal(await Order.countDocuments({ restaurantId: r._id }), 1);
  });
});
