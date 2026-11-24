/**
 * closeSession's own button is labeled "Close session (mark bill paid)" but used
 * to only set TableSession.endedAt — never actually stamping payment. Harmless
 * while revenue counted at punch time; a real under-counting bug now that revenue
 * counts on settlement (see settledMatch, orderRollup.js, and
 * 2026-08-30-settlement-based-revenue-recognition-design.md §4.5): a table closed
 * this way would silently vanish from every sales report forever. This pins the fix.
 */
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('closeSession stamps payment, matching its own label', () => {
  let mongoServer, Restaurant, Table, TableSession, Order, closeSession, ordersSummary;

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    Table = (await import('../models/Table.js')).default;
    TableSession = (await import('../models/TableSession.js')).default;
    Order = (await import('../models/Order.js')).default;
    ({ closeSession } = await import('./table.controller.js'));
    ({ ordersSummary } = await import('./order.controller.js'));
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

  let restaurant, table, session;
  beforeEach(async () => {
    await Promise.all([
      Restaurant.deleteMany({}), Table.deleteMany({}), TableSession.deleteMany({}), Order.deleteMany({}),
    ]);
    restaurant = await Restaurant.create({
      name: 'Close Session Cafe', slug: 'close-session-' + Date.now() + Math.random().toString(36).slice(2, 6),
      orderType: 'delivery',
      owner: { name: 'O', email: `o${Math.random().toString(36).slice(2)}@x.com`, phone: '0', passwordHash: 'h' },
      plan: { tier: 'starter', isActive: true },
      settings: { timezone: 'Asia/Kolkata' },
    });
    table = await Table.create({ restaurantId: restaurant._id, tableNumber: 12, qrToken: `t-${Date.now()}` });
    session = await TableSession.create({ restaurantId: restaurant._id, tableId: table._id, endedAt: null });
    await Order.create({
      restaurantId: restaurant._id, tableId: table._id, sessionId: session._id,
      orderType: 'dine_in', tableType: 'dine_in', orderNumber: 'CS-1', status: 'served',
      items: [{ name: 'Thali', quantity: 1, price: 300 }], subtotal: 300, total: 300,
      // no payment.status — this is exactly the running-table state closeSession must fix
    });
  });

  function mockReq(overrides = {}) {
    return {
      params: { restaurantId: restaurant._id.toString(), tableId: table._id.toString() },
      user: { id: 'owner-1', role: 'owner', restaurantId: restaurant._id.toString() },
      app: { get: () => null },
      ...overrides,
    };
  }
  function mockRes() {
    return { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  }

  test('stamps TableSession.payment.status=paid, not just endedAt', async () => {
    const res = mockRes();
    await closeSession(mockReq(), res, (e) => { throw e; });
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));

    const fresh = await TableSession.findById(session._id).lean();
    assert.ok(fresh.endedAt, 'session closed');
    assert.equal(fresh.payment?.status, 'paid', 'must actually be marked paid, matching the button label');
    assert.ok(fresh.payment?.paidAt, 'paidAt stamped');
  });

  test('stamps every order in the session, not just the session document', async () => {
    const res = mockRes();
    await closeSession(mockReq(), res, (e) => { throw e; });
    const order = await Order.findOne({ sessionId: session._id }).lean();
    assert.equal(order.payment?.status, 'paid');
    assert.ok(order.payment?.paidAt);
    assert.equal(order.paymentMethod, 'manual');
  });

  test('a cancelled round in the session is left alone', async () => {
    await Order.create({
      restaurantId: restaurant._id, tableId: table._id, sessionId: session._id,
      orderType: 'dine_in', tableType: 'dine_in', orderNumber: 'CS-2', status: 'cancelled',
      items: [], subtotal: 90, total: 90,
    });
    const res = mockRes();
    await closeSession(mockReq(), res, (e) => { throw e; });
    const cancelled = await Order.findOne({ orderNumber: 'CS-2' }).lean();
    assert.notEqual(cancelled.payment?.status, 'paid', 'a cancelled order was never actually paid for');
  });

  test('regression: a table closed this way now shows up in the Orders page summary', async () => {
    await closeSession(mockReq(), mockRes(), (e) => { throw e; });

    const req = { params: { restaurantId: restaurant._id.toString() }, user: { role: 'owner', restaurantId: restaurant._id.toString() }, query: {} };
    const res = mockRes();
    await ordersSummary(req, res, (e) => { throw e; });
    assert.equal(res.body.totalOrders, 1, 'the closed table must count toward sales, not vanish silently');
    assert.equal(res.body.totalRevenue, 300);
  });
});

// A table that bought nothing has no revenue to protect: stamping it paid writes a
// zero-rupee settled session into the books. The describe above pins the stamp for
// sessions with orders; this one pins the exemption for sessions without.
describe('closeSession clearing a table that never ordered', () => {
  let mongoServer, Restaurant, Table, TableSession, Order, closeSession;

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    Table = (await import('../models/Table.js')).default;
    TableSession = (await import('../models/TableSession.js')).default;
    Order = (await import('../models/Order.js')).default;
    ({ closeSession } = await import('./table.controller.js'));
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

  let restaurant, table, session;
  beforeEach(async () => {
    await Promise.all([
      Restaurant.deleteMany({}), Table.deleteMany({}), TableSession.deleteMany({}), Order.deleteMany({}),
    ]);
    restaurant = await Restaurant.create({
      name: 'Clear Table Cafe', slug: 'clear-table-' + Date.now() + Math.random().toString(36).slice(2, 6),
      orderType: 'delivery',
      owner: { name: 'O', email: `o${Math.random().toString(36).slice(2)}@x.com`, phone: '0', passwordHash: 'h' },
      plan: { tier: 'starter', isActive: true },
      settings: { timezone: 'Asia/Kolkata' },
    });
    table = await Table.create({ restaurantId: restaurant._id, tableNumber: 7, qrToken: `t-${Date.now()}` });
    session = await TableSession.create({ restaurantId: restaurant._id, tableId: table._id, endedAt: null });
  });

  function mockReq() {
    return {
      params: { restaurantId: restaurant._id.toString(), tableId: table._id.toString() },
      user: { id: 'owner-1', role: 'owner', restaurantId: restaurant._id.toString() },
      app: { get: () => null },
    };
  }
  function mockRes() {
    return { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  }
  const cancelledOrder = () => Order.create({
    restaurantId: restaurant._id, tableId: table._id, sessionId: session._id,
    orderType: 'dine_in', tableType: 'dine_in', orderNumber: 'CT-1', status: 'cancelled',
    items: [], subtotal: 90, total: 90,
  });

  test('sets endedAt and closedBy and leaves payment untouched', async () => {
    const res = mockRes();
    await closeSession(mockReq(), res, (e) => { throw e; });
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    const fresh = await TableSession.findById(session._id).lean();
    assert.ok(fresh.endedAt, 'session closed');
    assert.equal(fresh.closedBy, 'owner-1');
    assert.notEqual(fresh.payment?.status, 'paid', 'a table that bought nothing is not a paid session');
    assert.ok(!fresh.payment?.paidAt, 'no paidAt');
    assert.ok(!fresh.payment?.method, 'no payment method');
  });

  test('writes no payment stamps when the only order was cancelled', async () => {
    await cancelledOrder();
    const res = mockRes();
    await closeSession(mockReq(), res, (e) => { throw e; });
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    const fresh = await TableSession.findById(session._id).lean();
    assert.ok(fresh.endedAt, 'session closed');
    assert.notEqual(fresh.payment?.status, 'paid');
    assert.ok(!fresh.payment?.paidAt);
  });

  test('does not mark that cancelled order paid', async () => {
    await cancelledOrder();
    await closeSession(mockReq(), mockRes(), (e) => { throw e; });
    const o = await Order.findOne({ orderNumber: 'CT-1' }).lean();
    assert.notEqual(o.payment?.status, 'paid');
    assert.notEqual(o.paymentMethod, 'manual');
  });
});

describe('closeSession on a table with orders is unchanged', () => {
  let mongoServer, Restaurant, Table, TableSession, Order, closeSession;

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    Table = (await import('../models/Table.js')).default;
    TableSession = (await import('../models/TableSession.js')).default;
    Order = (await import('../models/Order.js')).default;
    ({ closeSession } = await import('./table.controller.js'));
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

  test('still stamps payment paid/manual on the session and every live order', async () => {
    await Promise.all([Restaurant.deleteMany({}), Table.deleteMany({}), TableSession.deleteMany({}), Order.deleteMany({})]);
    const restaurant = await Restaurant.create({
      name: 'Stamp Cafe', slug: 'stamp-' + Date.now() + Math.random().toString(36).slice(2, 6),
      orderType: 'delivery',
      owner: { name: 'O', email: `o${Math.random().toString(36).slice(2)}@x.com`, phone: '0', passwordHash: 'h' },
      plan: { tier: 'starter', isActive: true },
      settings: { timezone: 'Asia/Kolkata' },
    });
    const table = await Table.create({ restaurantId: restaurant._id, tableNumber: 8, qrToken: `t-${Date.now()}` });
    const session = await TableSession.create({ restaurantId: restaurant._id, tableId: table._id, endedAt: null });
    await Order.create({
      restaurantId: restaurant._id, tableId: table._id, sessionId: session._id,
      orderType: 'dine_in', tableType: 'dine_in', orderNumber: 'ST-1', status: 'served',
      items: [{ name: 'Thali', quantity: 1, price: 300 }], subtotal: 300, total: 300,
    });
    const req = {
      params: { restaurantId: restaurant._id.toString(), tableId: table._id.toString() },
      user: { id: 'owner-1', role: 'owner', restaurantId: restaurant._id.toString() },
      app: { get: () => null },
    };
    const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
    await closeSession(req, res, (e) => { throw e; });
    const s = await TableSession.findById(session._id).lean();
    assert.equal(s.payment.status, 'paid');
    assert.equal(s.payment.method, 'manual');
    assert.ok(s.payment.paidAt);
    const o = await Order.findOne({ orderNumber: 'ST-1' }).lean();
    assert.equal(o.payment.status, 'paid');
    assert.equal(o.paymentMethod, 'manual');
  });
});
