/**
 * Tile status vocabulary behind flags.tableBillStates (Seated / Bill due /
 * Bill asked / Bill printed). Flag off must keep the legacy `pending_bill`.
 *
 * Run:
 *   cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod \
 *     node --test src/controllers/tableBillStates.test.js
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer;
let Restaurant, Table, TableSession, Order;
let getActiveOrdersByTable;

before(async () => {
  mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongoServer.getUri());
  Restaurant = (await import('../models/Restaurant.js')).default;
  Table = (await import('../models/Table.js')).default;
  TableSession = (await import('../models/TableSession.js')).default;
  Order = (await import('../models/Order.js')).default;
  getActiveOrdersByTable = (await import('./order.controller.js')).getActiveOrdersByTable;
});

after(async () => {
  await mongoose.disconnect();
  await mongoServer.stop();
});

async function seedRestaurant(flags = { tableBillStates: true }) {
  const unique = Date.now() + Math.random().toString(36).slice(2);
  return Restaurant.create({
    name: 'Test Restaurant',
    slug: `test-${unique}`,
    plan: { tier: 'growth', isActive: true },
    settings: {},
    flags,
    owner: {
      name: 'Test Owner',
      email: `owner-${unique}@test.com`,
      phone: '9999999999',
      passwordHash: 'placeholder-hash',
    },
  });
}

let tableCounter = 1;
async function seedTable(restaurantId) {
  return Table.create({
    restaurantId,
    tableNumber: tableCounter++,
    qrToken: `tok-${Math.random().toString(36).slice(2)}`,
    isActive: true,
    tableType: 'dine_in',
  });
}

async function seedSession(restaurantId, tableId, extra = {}) {
  return TableSession.create({
    restaurantId,
    tableId,
    startedAt: new Date(),
    lastActivityAt: new Date(),
    ...extra,
  });
}

async function seedOrder(restaurantId, tableId, sessionId, extra = {}) {
  return Order.create({
    restaurantId,
    tableId,
    sessionId,
    orderType: 'dine_in',
    source: 'direct',
    status: 'served',
    orderNumber: `ORD-${Math.floor(Math.random() * 9000 + 1000)}`,
    items: [{ name: 'Chai', quantity: 1, price: 140, total: 140 }],
    subtotal: 140,
    total: 140,
    ...extra,
  });
}

async function statusOf(rid, table) {
  const req = { params: { restaurantId: rid.toString() }, user: { restaurantId: rid.toString() } };
  let body = null;
  const res = { json: (b) => { body = b; }, status: () => res };
  await getActiveOrdersByTable(req, res, (err) => { throw err; });
  return body.tables.find((t) => String(t.tableId) === String(table._id)).status;
}

describe('tile status with tableBillStates on', () => {
  it('a session with no orders is seated', async () => {
    const r = await seedRestaurant();
    const t = await seedTable(r._id);
    await seedSession(r._id, t._id);
    assert.equal(await statusOf(r._id, t), 'seated');
  });

  it('a session whose only order was cancelled is seated', async () => {
    const r = await seedRestaurant();
    const t = await seedTable(r._id);
    const s = await seedSession(r._id, t._id);
    await seedOrder(r._id, t._id, s._id, { status: 'cancelled' });
    assert.equal(await statusOf(r._id, t), 'seated');
  });

  it('a served order with no bill request is bill_due', async () => {
    const r = await seedRestaurant();
    const t = await seedTable(r._id);
    const s = await seedSession(r._id, t._id);
    await seedOrder(r._id, t._id, s._id);
    assert.equal(await statusOf(r._id, t), 'bill_due');
  });

  it('billRequestedAt makes it bill_asked', async () => {
    const r = await seedRestaurant();
    const t = await seedTable(r._id);
    const s = await seedSession(r._id, t._id, { billRequestedAt: new Date() });
    await seedOrder(r._id, t._id, s._id);
    assert.equal(await statusOf(r._id, t), 'bill_asked');
  });

  it('billPrintedAt makes it bill_printed', async () => {
    const r = await seedRestaurant();
    const t = await seedTable(r._id);
    const s = await seedSession(r._id, t._id, { billPrintedAt: new Date() });
    await seedOrder(r._id, t._id, s._id);
    assert.equal(await statusOf(r._id, t), 'bill_printed');
  });

  it('billPrintedAt beats billRequestedAt', async () => {
    const r = await seedRestaurant();
    const t = await seedTable(r._id);
    const s = await seedSession(r._id, t._id, { billRequestedAt: new Date(), billPrintedAt: new Date() });
    await seedOrder(r._id, t._id, s._id);
    assert.equal(await statusOf(r._id, t), 'bill_printed');
  });

  it('a live order beats a printed bill', async () => {
    const r = await seedRestaurant();
    const t = await seedTable(r._id);
    const s = await seedSession(r._id, t._id, { billPrintedAt: new Date() });
    await seedOrder(r._id, t._id, s._id, { status: 'received' });
    assert.equal(await statusOf(r._id, t), 'received');
  });

  it('pending_approval still wins as pending_captain', async () => {
    const r = await seedRestaurant();
    const t = await seedTable(r._id);
    const s = await seedSession(r._id, t._id, { billPrintedAt: new Date() });
    await seedOrder(r._id, t._id, s._id, { status: 'pending_approval' });
    assert.equal(await statusOf(r._id, t), 'pending_captain');
  });

  it('a printed bill on the parent colours a merged child tile', async () => {
    const r = await seedRestaurant();
    const parent = await seedTable(r._id);
    const child = await seedTable(r._id);
    const s = await seedSession(r._id, parent._id, {
      mergedTableIds: [child._id],
      billPrintedAt: new Date(),
    });
    await seedOrder(r._id, parent._id, s._id);
    assert.equal(await statusOf(r._id, parent), 'bill_printed');
    assert.equal(await statusOf(r._id, child), 'bill_printed');
  });

  it('a printed bill on the primary session shows across two open sessions on one table', async () => {
    // The unique open-session index forbids two sessions on the same tableId,
    // so the second arrives through a merge: the child tile sees its own empty
    // session AND the parent's printed one. The latest order picks the primary.
    const r = await seedRestaurant();
    const parent = await seedTable(r._id);
    const child = await seedTable(r._id);
    const primary = await seedSession(r._id, parent._id, {
      mergedTableIds: [child._id],
      billPrintedAt: new Date(),
    });
    await seedSession(r._id, child._id); // empty, unprinted
    await seedOrder(r._id, parent._id, primary._id);
    assert.equal(await statusOf(r._id, child), 'bill_printed');
  });
});

describe('tile status with tableBillStates off', () => {
  it('a session with no orders is pending_bill', async () => {
    const r = await seedRestaurant({});
    const t = await seedTable(r._id);
    await seedSession(r._id, t._id);
    assert.equal(await statusOf(r._id, t), 'pending_bill');
  });

  it('a served order with billPrintedAt set is still pending_bill', async () => {
    const r = await seedRestaurant({});
    const t = await seedTable(r._id);
    const s = await seedSession(r._id, t._id, { billPrintedAt: new Date() });
    await seedOrder(r._id, t._id, s._id);
    assert.equal(await statusOf(r._id, t), 'pending_bill');
  });
});
