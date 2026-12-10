// Convert a takeaway/counter order to dine-in on a free table (#9, KYC).
//
// Most of the value here is in the refusals: moving a settled bill or dropping an
// order onto an occupied table would corrupt someone's money, not just annoy them.

import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, Restaurant, Order, Table, TableSession, moveOrderToTable, rid;

function mockRes() {
  return {
    statusCode: 200, body: null,
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; return this; },
  };
}
const mockReq = (over = {}) => ({
  user: { restaurantId: rid, id: rid, role: 'owner' },
  params: { restaurantId: rid },
  body: {},
  app: { get: () => null },   // no io in tests
  ...over,
});

before(async () => {
  mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongoServer.getUri());
  Restaurant = (await import('../models/Restaurant.js')).default;
  Order = (await import('../models/Order.js')).default;
  Table = (await import('../models/Table.js')).default;
  TableSession = (await import('../models/TableSession.js')).default;
  ({ moveOrderToTable } = await import('./order.controller.js'));
});
after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

beforeEach(async () => {
  await Promise.all([Restaurant.deleteMany({}), Order.deleteMany({}), Table.deleteMany({}), TableSession.deleteMany({})]);
  const r = await Restaurant.create({
    name: 'KYC', owner: { name: 'O', email: `o${Date.now()}@x.com`, phone: '9', passwordHash: 'x' },
  });
  rid = r._id.toString();
});

// qrToken carries a unique index, so every fixture table needs a distinct one.
const makeTable = (n = 5) => Table.create({ restaurantId: rid, tableNumber: n, name: `Table ${n}`, isActive: true, qrToken: `qr-${n}-${Date.now()}-${Math.round(Math.random() * 1e6)}` });
const makeTakeaway = (over = {}) => Order.create({
  restaurantId: rid, orderNumber: 'ORD-1', orderType: 'counter', tableType: 'counter',
  isTakeaway: true, status: 'preparing', total: 300,
  items: [{ name: 'Naan', quantity: 1, price: 300 }], ...over,
});

describe('moving a takeaway order to a free table', () => {
  test('converts it to a dine-in order under that table', async () => {
    const table = await makeTable(5);
    const order = await makeTakeaway();
    const res = mockRes();
    await moveOrderToTable(mockReq({ params: { restaurantId: rid, orderId: order._id.toString() }, body: { tableId: table._id.toString() } }), res, (e) => { throw e; });

    assert.equal(res.statusCode, 200);
    const fresh = await Order.findById(order._id).lean();
    assert.equal(fresh.orderType, 'dine_in');
    assert.equal(fresh.tableType, 'dine_in');
    assert.equal(fresh.isTakeaway, false);
    assert.equal(String(fresh.tableId), String(table._id));
    assert.equal(fresh.tableNumber, 5);
  });

  test('creates the TableSession a counter order never had', async () => {
    // Without a session the table map, bill and settle sheet have nothing to read.
    const table = await makeTable(6);
    const order = await makeTakeaway();
    const res = mockRes();
    await moveOrderToTable(mockReq({ params: { restaurantId: rid, orderId: order._id.toString() }, body: { tableId: table._id.toString() } }), res, (e) => { throw e; });

    const fresh = await Order.findById(order._id).lean();
    assert.ok(fresh.sessionId, 'order must be attached to a session');
    const session = await TableSession.findById(fresh.sessionId).lean();
    assert.equal(String(session.tableId), String(table._id));
    assert.ok(!session.endedAt, 'session should remain open');
  });

  test('carries the customer across so the table shows who is sitting there', async () => {
    const table = await makeTable(7);
    const order = await makeTakeaway({ customerName: 'Asha', customerPhone: '9876543210' });
    const res = mockRes();
    await moveOrderToTable(mockReq({ params: { restaurantId: rid, orderId: order._id.toString() }, body: { tableId: table._id.toString() } }), res, (e) => { throw e; });

    const fresh = await Order.findById(order._id).lean();
    const session = await TableSession.findById(fresh.sessionId).lean();
    assert.equal(session.customerName, 'Asha');
  });

  test('does NOT re-price — the guest was already quoted', async () => {
    // Zone pricing can make the same dish dearer in the AC section. Raising the
    // bill because someone sat down would be indefensible.
    const table = await makeTable(8);
    const order = await makeTakeaway({ total: 300 });
    const res = mockRes();
    await moveOrderToTable(mockReq({ params: { restaurantId: rid, orderId: order._id.toString() }, body: { tableId: table._id.toString() } }), res, (e) => { throw e; });

    const fresh = await Order.findById(order._id).lean();
    assert.equal(fresh.total, 300);
    assert.equal(fresh.items[0].price, 300);
  });
});

describe('refusals', () => {
  test('refuses an occupied table rather than merging into its bill', async () => {
    const table = await makeTable(9);
    await TableSession.create({ restaurantId: rid, tableId: table._id, startedAt: new Date() });
    const order = await makeTakeaway();
    const res = mockRes();
    await moveOrderToTable(mockReq({ params: { restaurantId: rid, orderId: order._id.toString() }, body: { tableId: table._id.toString() } }), res, (e) => { throw e; });

    assert.equal(res.statusCode, 409);
    const fresh = await Order.findById(order._id).lean();
    assert.equal(fresh.orderType, 'counter', 'order must be untouched');
  });

  test('refuses a settled bill — the money is already reconciled at the counter', async () => {
    const table = await makeTable(10);
    const order = await makeTakeaway({ payment: { status: 'paid', method: 'cash' } });
    const res = mockRes();
    await moveOrderToTable(mockReq({ params: { restaurantId: rid, orderId: order._id.toString() }, body: { tableId: table._id.toString() } }), res, (e) => { throw e; });
    assert.equal(res.statusCode, 409);
  });

  test('refuses a cancelled order', async () => {
    const table = await makeTable(11);
    const order = await makeTakeaway({ status: 'cancelled' });
    const res = mockRes();
    await moveOrderToTable(mockReq({ params: { restaurantId: rid, orderId: order._id.toString() }, body: { tableId: table._id.toString() } }), res, (e) => { throw e; });
    assert.equal(res.statusCode, 409);
  });

  test('refuses a delivery order', async () => {
    const table = await makeTable(12);
    const order = await makeTakeaway({ orderType: 'delivery', isTakeaway: false });
    const res = mockRes();
    await moveOrderToTable(mockReq({ params: { restaurantId: rid, orderId: order._id.toString() }, body: { tableId: table._id.toString() } }), res, (e) => { throw e; });
    assert.equal(res.statusCode, 400);
  });

  test('refuses an order already sitting on a table', async () => {
    const table = await makeTable(13);
    const other = await makeTable(14);
    const sess = await TableSession.create({ restaurantId: rid, tableId: other._id, startedAt: new Date() });
    const order = await makeTakeaway({ orderType: 'dine_in', sessionId: sess._id, tableId: other._id });
    const res = mockRes();
    await moveOrderToTable(mockReq({ params: { restaurantId: rid, orderId: order._id.toString() }, body: { tableId: table._id.toString() } }), res, (e) => { throw e; });
    assert.equal(res.statusCode, 400);
  });

  test('refuses an unknown or inactive table', async () => {
    const order = await makeTakeaway();
    for (const tid of [new mongoose.Types.ObjectId().toString()]) {
      const res = mockRes();
      await moveOrderToTable(mockReq({ params: { restaurantId: rid, orderId: order._id.toString() }, body: { tableId: tid } }), res, (e) => { throw e; });
      assert.equal(res.statusCode, 404);
    }
    const inactive = await Table.create({ restaurantId: rid, tableNumber: 99, name: 'Old', isActive: false, qrToken: `qr-99-${Date.now()}` });
    const res = mockRes();
    await moveOrderToTable(mockReq({ params: { restaurantId: rid, orderId: order._id.toString() }, body: { tableId: inactive._id.toString() } }), res, (e) => { throw e; });
    assert.equal(res.statusCode, 404);
  });

  test('requires a tableId', async () => {
    const order = await makeTakeaway();
    const res = mockRes();
    await moveOrderToTable(mockReq({ params: { restaurantId: rid, orderId: order._id.toString() }, body: {} }), res, (e) => { throw e; });
    assert.equal(res.statusCode, 400);
  });
});
