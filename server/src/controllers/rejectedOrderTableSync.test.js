/**
 * #311 — rejecting a PWA order from the approval bar left the table "Bill asked".
 *
 * Reject flipped the order to `rejected` but, unlike cancelOrder, never closed the
 * table session. With no live order left, getActiveOrdersByTable fell through to
 * status 'pending_bill' ("Bill asked") and still counted the rejected order in
 * runningTotal. It also told only the customer, never the dashboards.
 *
 * Run:
 *   cd server && node --test src/controllers/rejectedOrderTableSync.test.js
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer;
let Restaurant, Table, TableSession, Order;
let rejectOrder, roomRejectOrder, getActiveOrdersByTable;

before(async () => {
  process.env.JWT_SECRET ||= 'test-secret-at-least-32-chars-long-yes';
  process.env.PAYMENT_ENCRYPTION_KEY ||= 'a'.repeat(64);
  mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongoServer.getUri());
  Restaurant = (await import('../models/Restaurant.js')).default;
  Table = (await import('../models/Table.js')).default;
  TableSession = (await import('../models/TableSession.js')).default;
  Order = (await import('../models/Order.js')).default;
  ({ rejectOrder } = await import('./orderApproval.controller.js'));
  ({ rejectOrder: roomRejectOrder } = await import('./roomService.controller.js'));
  ({ getActiveOrdersByTable } = await import('./order.controller.js'));
});

after(async () => {
  await mongoose.disconnect();
  await mongoServer.stop();
});

/** Records every emit as { ns, room, event, payload }. */
function fakeIo() {
  const emits = [];
  const target = (ns) => ({
    to: (room) => ({ emit: (event, payload) => emits.push({ ns, room, event, payload }) }),
  });
  const io = { ...target('/'), of: (ns) => target(ns), emits };
  return io;
}

function makeRes() {
  const res = { statusCode: 200, body: null };
  res.status = (c) => { res.statusCode = c; return res; };
  res.json = (b) => { res.body = b; return res; };
  return res;
}
const next = (err) => { throw err; };

async function seed({ tableType = 'dine_in' } = {}) {
  const u = `${Date.now()}${Math.random().toString(36).slice(2)}`;
  const r = await Restaurant.create({
    name: 'Sync Cafe',
    plan: { tier: 'growth', isActive: true },
    settings: {},
    owner: { name: 'O', email: `o-${u}@t.com`, phone: '9999999999', passwordHash: 'h' },
  });
  const t = await Table.create({ restaurantId: r._id, tableNumber: 6, qrToken: `tok-${u}`, tableType });
  const s = await TableSession.create({ restaurantId: r._id, tableId: t._id, startedAt: new Date(), lastActivityAt: new Date() });
  return { r, t, s };
}

let seq = 0;
function seedOrder({ r, t, s }, extra = {}) {
  seq += 1;
  return Order.create({
    restaurantId: r._id,
    tableId: t._id,
    sessionId: s._id,
    orderType: 'dine_in',
    status: 'pending_approval',
    orderNumber: `ORD-${8700 + seq}`,
    items: [{ menuItemId: new mongoose.Types.ObjectId(), name: 'Earl Grey', quantity: 1, price: 126 }],
    subtotal: 126,
    total: 126,
    ...extra,
  });
}

async function reject(ctx, order, io = null, fn = rejectOrder) {
  const res = makeRes();
  await fn(
    {
      params: { restaurantId: String(ctx.r._id), orderId: String(order._id) },
      body: { captainNote: 'Item not available' },
      user: { id: new mongoose.Types.ObjectId().toString(), role: 'manager', restaurantId: String(ctx.r._id) },
      app: { get: (k) => (k === 'io' ? io : null) },
    },
    res,
    next,
  );
  return res;
}

async function tableEntry(ctx) {
  let body = null;
  const res = { json: (b) => { body = b; }, status: () => res };
  await getActiveOrdersByTable(
    { params: { restaurantId: String(ctx.r._id) }, user: { restaurantId: String(ctx.r._id) } },
    res,
    next,
  );
  return body.tables.find((x) => String(x.tableId) === String(ctx.t._id));
}

describe('rejecting the only order on a table (#311)', () => {
  it('closes the table session so the spot is free, not "Bill asked"', async () => {
    const ctx = await seed();
    const order = await seedOrder(ctx);
    assert.equal((await tableEntry(ctx)).status, 'pending_captain');

    const res = await reject(ctx, order);
    assert.equal(res.statusCode, 200);

    const session = await TableSession.findById(ctx.s._id).lean();
    assert.ok(session.endedAt, 'session should be closed');
    const entry = await tableEntry(ctx);
    assert.equal(entry.status, 'free');
    assert.notEqual(entry.status, 'pending_bill');
  });

  it('tells the dashboards (board rooms), not only the customer', async () => {
    const ctx = await seed();
    const order = await seedOrder(ctx);
    const io = fakeIo();
    await reject(ctx, order, io);

    const board = io.emits.find((e) => e.ns === '/' && e.event === 'order:updated');
    assert.ok(board, 'order:updated should reach the restaurant board room');
    assert.equal(board.payload.status, 'rejected');
    const customer = io.emits.find((e) => e.ns === '/customer' && e.room === `order:${order._id}`);
    assert.equal(customer?.payload?.status, 'rejected');
  });

  it('does not send the diner to the goodbye screen (no session:closed)', async () => {
    // The PWA treats session:closed as "your visit ended" and shows the goodbye
    // view; a diner whose order was just declined must see the reason instead.
    const ctx = await seed();
    const order = await seedOrder(ctx);
    const io = fakeIo();
    await reject(ctx, order, io);
    assert.equal(io.emits.filter((e) => e.event === 'session:closed').length, 0);
  });

  it('room-service reject closes the session the same way', async () => {
    const ctx = await seed({ tableType: 'room' });
    const order = await seedOrder(ctx);
    const res = await reject(ctx, order, fakeIo(), roomRejectOrder);
    assert.equal(res.statusCode, 200);
    assert.ok((await TableSession.findById(ctx.s._id).lean()).endedAt, 'session should be closed');
  });
});

describe('rejecting one order on a table that has another live order', () => {
  it('keeps the session open and leaves the rejected amount out of the running total', async () => {
    const ctx = await seed();
    await seedOrder(ctx, { status: 'received', total: 200, subtotal: 200, createdAt: new Date(Date.now() - 60000) });
    const order = await seedOrder(ctx);

    await reject(ctx, order);

    assert.equal((await TableSession.findById(ctx.s._id).lean()).endedAt ?? null, null, 'session stays open');
    const entry = await tableEntry(ctx);
    assert.equal(entry.status, 'received');
    assert.equal(entry.runningTotal, 200, 'rejected ₹126 must not be billed');
  });
});

describe('a session already stuck open with only a rejected order (data from before the fix)', () => {
  it('is not shown as "Bill asked" with the rejected amount', async () => {
    const ctx = await seed();
    await seedOrder(ctx, { status: 'rejected' });
    const entry = await tableEntry(ctx);
    assert.notEqual(entry.status, 'pending_bill');
    assert.equal(entry.runningTotal, 0);
  });
});
