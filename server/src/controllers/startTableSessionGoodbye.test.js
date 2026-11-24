/**
 * Task 4 — a settled table must not re-occupy itself when a customer's phone
 * calls start-session again. See spec §7.5.
 *
 * Run: cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod \
 *   node --test src/controllers/startTableSessionGoodbye.test.js
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer;
let Restaurant, Table, TableSession, Order;
let startTableSession, hashOwnerToken;

before(async () => {
  mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongoServer.getUri());
  Restaurant = (await import('../models/Restaurant.js')).default;
  Table = (await import('../models/Table.js')).default;
  TableSession = (await import('../models/TableSession.js')).default;
  Order = (await import('../models/Order.js')).default;
  startTableSession = (await import('./public.controller.js')).startTableSession;
  hashOwnerToken = (await import('../utils/ownerToken.js')).hashOwnerToken;
});

after(async () => {
  await mongoose.disconnect();
  await mongoServer.stop();
});

async function seed({ flag = true, settings = {} } = {}) {
  const u = Date.now() + Math.random().toString(36).slice(2);
  const restaurant = await Restaurant.create({
    name: 'Goodbye Test',
    slug: `gb-${u}`,
    plan: { tier: 'growth', isActive: true },
    settings,
    flags: { tableBillStates: flag },
    owner: { name: 'O', email: `o-${u}@t.com`, phone: '9999999999', passwordHash: 'x' },
  });
  const table = await Table.create({
    restaurantId: restaurant._id,
    tableNumber: 1,
    qrToken: `tok-${u}`,
    isActive: true,
    tableType: 'dine_in',
  });
  return { restaurant, table };
}

const MIN = 60 * 1000;

/** An ended session, optionally with an order, holding a known owner token. */
async function endedSession({ restaurant, table }, { endedAgoMin = 5, closedBy = 'staff1', withOrder = true, orderStatus = 'received' } = {}) {
  const ownerToken = 'tok-' + Math.random().toString(36).slice(2);
  const session = await TableSession.create({
    restaurantId: restaurant._id,
    tableId: table._id,
    startedAt: new Date(Date.now() - 120 * MIN),
    lastActivityAt: new Date(Date.now() - 10 * MIN),
    endedAt: new Date(Date.now() - endedAgoMin * MIN),
    closedBy,
    ownerTokenHash: hashOwnerToken(ownerToken),
  });
  if (withOrder) {
    await Order.create({
      restaurantId: restaurant._id,
      tableId: table._id,
      sessionId: session._id,
      orderType: 'dine_in',
      source: 'direct',
      status: orderStatus,
      orderNumber: `ORD-${Math.floor(Math.random() * 9000 + 1000)}`,
      items: [{ name: 'Chai', quantity: 1, price: 140, total: 140 }],
      subtotal: 140,
      total: 140,
    });
  }
  return { session, ownerToken };
}

async function call(table, body = {}) {
  const req = { body: { token: table.qrToken, ...body }, query: {} };
  let out;
  const res = {
    status(c) { this.code = c; return this; },
    json(b) { out = { code: this.code, body: b }; return this; },
  };
  let err;
  await startTableSession(req, res, (e) => { err = e; });
  if (err) throw err;
  return out;
}

const countSessions = (s) => TableSession.countDocuments({ restaurantId: s.restaurant._id });

describe('startTableSession after a settle', () => {
  it('answers closed: true to a matching ownerToken on a settled session with orders', async () => {
    const s = await seed();
    const { session, ownerToken } = await endedSession(s);
    const r = await call(s.table, { ownerToken });
    assert.equal(r.code, 200);
    assert.equal(r.body.started, false);
    assert.equal(r.body.closed, true);
    assert.equal(String(r.body.sessionId), String(session._id));
    assert.equal(String(r.body.tableId), String(s.table._id));
    assert.equal(String(r.body.restaurantId), String(s.restaurant._id));
  });

  it('answers closed: true to a matching sessionId in the body', async () => {
    const s = await seed();
    const { session } = await endedSession(s);
    const r = await call(s.table, { sessionId: String(session._id) });
    assert.equal(r.body.closed, true);
    assert.equal(r.body.started, false);
  });

  it('creates NO new session when it answers closed', async () => {
    const s = await seed();
    const { ownerToken } = await endedSession(s);
    await call(s.table, { ownerToken });
    assert.equal(await countSessions(s), 1);
    assert.equal(await TableSession.countDocuments({ restaurantId: s.restaurant._id, endedAt: null }), 0);
  });

  it('creates a new session when the stored session ended 45 minutes ago', async () => {
    const s = await seed();
    const { ownerToken } = await endedSession(s, { endedAgoMin: 45 });
    const r = await call(s.table, { ownerToken });
    assert.equal(r.code, 201);
    assert.equal(r.body.started, true);
    assert.notEqual(r.body.closed, true);
  });

  it('creates a new session for a phone with neither token nor sessionId', async () => {
    const s = await seed();
    await endedSession(s);
    const r = await call(s.table, {});
    assert.equal(r.code, 201);
    assert.equal(r.body.started, true);
  });

  it('creates a new session when the ended session had NO orders', async () => {
    const s = await seed();
    const { ownerToken, session } = await endedSession(s, { withOrder: false });
    const r = await call(s.table, { ownerToken, sessionId: String(session._id) });
    assert.equal(r.code, 201);
    assert.equal(r.body.started, true);
  });

  it('creates a new session when the only order on the ended session was cancelled', async () => {
    const s = await seed();
    const { ownerToken } = await endedSession(s, { orderStatus: 'cancelled' });
    const r = await call(s.table, { ownerToken });
    assert.equal(r.code, 201);
  });

  it('creates a new session when the only order on the ended session was rejected (cancel auto-close shape)', async () => {
    const s = await seed();
    const { ownerToken, session } = await endedSession(s, { orderStatus: 'rejected' });
    const r = await call(s.table, { ownerToken, sessionId: String(session._id) });
    assert.equal(r.code, 201);
    assert.equal(r.body.started, true);
    assert.notEqual(r.body.closed, true);
  });

  it('creates a new session when the ended session holds only a rejected and a cancelled order', async () => {
    const s = await seed();
    const { ownerToken, session } = await endedSession(s, { orderStatus: 'rejected' });
    await Order.create({
      restaurantId: s.restaurant._id, tableId: s.table._id, sessionId: session._id, orderType: 'dine_in',
      source: 'direct', status: 'cancelled', orderNumber: `ORD-${Math.floor(Math.random() * 9000 + 1000)}`,
      items: [{ name: 'Chai', quantity: 1, price: 140, total: 140 }], subtotal: 140, total: 140,
    });
    const r = await call(s.table, { ownerToken });
    assert.equal(r.code, 201);
  });

  it('creates a new session when the ended session was closed by idle_timeout', async () => {
    const s = await seed();
    const { ownerToken, session } = await endedSession(s, { closedBy: 'idle_timeout' });
    const r = await call(s.table, { ownerToken, sessionId: String(session._id) });
    assert.equal(r.code, 201);
    assert.equal(r.body.started, true);
  });

  it('creates a new session when flags.tableBillStates is off', async () => {
    const s = await seed({ flag: false });
    const { ownerToken } = await endedSession(s);
    const r = await call(s.table, { ownerToken });
    assert.equal(r.code, 201);
    assert.equal(r.body.started, true);
  });

  it('matches a session that reached this table through mergedTableIds', async () => {
    const s = await seed();
    const other = await Table.create({
      restaurantId: s.restaurant._id, tableNumber: 2, qrToken: `tok2-${Math.random()}`, isActive: true, tableType: 'dine_in',
    });
    const { session, ownerToken } = await endedSession({ restaurant: s.restaurant, table: other });
    await TableSession.updateOne({ _id: session._id }, { $set: { mergedTableIds: [s.table._id] } });
    const r = await call(s.table, { ownerToken });
    assert.equal(r.body.closed, true);
  });

  it('still refuses with TABLE_NOT_OCCUPIED when requireTableOccupancy blocks it', async () => {
    const s = await seed({ settings: { requireTableOccupancy: true } });
    await Table.updateOne({ _id: s.table._id }, { $set: { orderingEnabled: false } });
    const { ownerToken } = await endedSession(s);
    const r = await call(s.table, { ownerToken });
    assert.equal(r.code, 403);
    assert.equal(r.body.error, 'TABLE_NOT_OCCUPIED');
  });

  // NOTE: the real guarantee is that the goodbye branch is read-only; this is not race-safety evidence.
  it('answers closed to BOTH of two concurrent calls from that session', async () => {
    const s = await seed();
    const { ownerToken, session } = await endedSession(s);
    const [a, b] = await Promise.all([
      call(s.table, { ownerToken }),
      call(s.table, { sessionId: String(session._id) }),
    ]);
    assert.equal(a.body.closed, true);
    assert.equal(b.body.closed, true);
    assert.equal(await countSessions(s), 1);
  });

  it('answers closed just inside the window (29 minutes)', async () => {
    const s = await seed();
    const { ownerToken } = await endedSession(s, { endedAgoMin: 29 });
    const r = await call(s.table, { ownerToken });
    assert.equal(r.body.closed, true);
  });

  it('joins the live session, no goodbye, when a newer open session exists on the table', async () => {
    const s = await seed();
    const { ownerToken } = await endedSession(s);
    const live = await TableSession.create({
      restaurantId: s.restaurant._id, tableId: s.table._id, startedAt: new Date(), lastActivityAt: new Date(),
    });
    const r = await call(s.table, { ownerToken });
    assert.equal(r.code, 200);
    assert.equal(r.body.started, false);
    assert.notEqual(r.body.closed, true);
    assert.equal(String(r.body.sessionId), String(live._id));
    assert.equal(await countSessions(s), 2);
  });

  it('merge-shaped: absorbed table, closedBy merge, live successor carrying mergedTableIds -> no goodbye', async () => {
    const s = await seed();
    const parent = await Table.create({
      restaurantId: s.restaurant._id, tableNumber: 9, qrToken: `tokp-${Math.random()}`, isActive: true, tableType: 'dine_in',
    });
    const { ownerToken } = await endedSession(s, { endedAgoMin: 1, closedBy: 'merge' });
    const live = await TableSession.create({
      restaurantId: s.restaurant._id, tableId: parent._id, mergedTableIds: [s.table._id],
      startedAt: new Date(), lastActivityAt: new Date(),
    });
    const r = await call(s.table, { ownerToken });
    // No goodbye. What follows is today's upsert, which matches only tableId
    // (not mergedTableIds) — pre-existing behaviour, out of scope for this task.
    assert.notEqual(r.body.closed, true);
    assert.ok(live._id);
  });
});
