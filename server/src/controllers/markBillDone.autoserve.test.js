// server/src/controllers/markBillDone.autoserve.test.js
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('markBillDone auto-serve (flag-gated)', () => {
  let mongoServer, Order, Restaurant, Table, TableSession, markBillDone;
  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Order = (await import('../models/Order.js')).default;
    Restaurant = (await import('../models/Restaurant.js')).default;
    Table = (await import('../models/Table.js')).default;
    TableSession = (await import('../models/TableSession.js')).default;
    ({ markBillDone } = await import('./table.controller.js'));
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });
  beforeEach(async () => { await Promise.all([Order.deleteMany({}), Restaurant.deleteMany({}), Table.deleteMany({}), TableSession.deleteMany({})]); });

  function res() { return { code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } }; }

  async function seed(flagOn) {
    const r = await Restaurant.create({ name: 'R', owner: { name: 'O', email: `o${Math.random()}@x.c`, phone: '1', passwordHash: 'h' }, segment: 'cafe', flags: { spotMapOrdering: flagOn } });
    const t = await Table.create({ restaurantId: r._id, tableNumber: 1 });
    const s = await TableSession.create({ restaurantId: r._id, tableId: t._id, endedAt: null });
    const o = await Order.create({ restaurantId: r._id, tableId: t._id, sessionId: s._id, orderType: 'dine_in', orderNumber: 'O1', status: 'ready', items: [{ name: 'A', quantity: 1, price: 10 }], subtotal: 10, total: 10 });
    return { r, t, o };
  }
  const reqFor = (r, t) => ({ params: { restaurantId: r._id.toString(), tableId: t._id.toString() }, body: { paymentSplits: [{ method: 'cash', amount: 10 }] }, user: { id: r._id.toString(), restaurantId: r._id.toString() }, app: { get: () => null } });

  test('flag ON: unserved items auto-served on settle', async () => {
    const { r, t, o } = await seed(true);
    await markBillDone(reqFor(r, t), res(), (e) => { if (e) throw e; });
    const fresh = await Order.findById(o._id).lean();
    assert.equal(fresh.items[0].served, true);
    assert.equal(fresh.status, 'served');
  });

  test('flag OFF: items NOT auto-served on settle', async () => {
    const { r, t, o } = await seed(false);
    await markBillDone(reqFor(r, t), res(), (e) => { if (e) throw e; });
    const fresh = await Order.findById(o._id).lean();
    assert.equal(fresh.items[0].served, false);
    assert.notEqual(fresh.status, 'served');
  });
});
