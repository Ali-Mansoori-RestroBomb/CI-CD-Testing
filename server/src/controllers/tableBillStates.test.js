/**
 * Tile status vocabulary behind flags.tableBillStates (Seated / Bill due /
 * Bill asked / Bill printed). Flag off must keep the legacy `pending_bill`.
 *
 * Run:
 *   cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod \
 *     node --test src/controllers/tableBillStates.test.js
 */
import { describe, it, before, after, mock } from 'node:test';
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

describe('a live order only beats a printed bill when it is a NEW round', () => {
  // Measured on prod 2026-11-24: 96% of orders on currently-open tables sit in a LIVE
  // status (`received`) from punch until settle, because settle is what flips spot-map
  // orders to `served` and nothing on the spot map marks an order served before then.
  // La Tinns had 17 live / 0 served. So "any live order beats a printed bill" meant
  // bill_printed could never appear at the store that filed the ticket.
  it('a live order punched BEFORE the bill was printed does not hide bill_printed', async () => {
    const r = await seedRestaurant();
    const t = await seedTable(r._id);
    const printedAt = new Date();
    const s = await seedSession(r._id, t._id, { billPrintedAt: printedAt });
    await seedOrder(r._id, t._id, s._id, {
      status: 'received',
      createdAt: new Date(printedAt.getTime() - 20 * 60 * 1000),
    });
    assert.equal(await statusOf(r._id, t), 'bill_printed');
  });

  it('a live order punched AFTER the bill was printed takes the tile back', async () => {
    const r = await seedRestaurant();
    const t = await seedTable(r._id);
    const printedAt = new Date(Date.now() - 20 * 60 * 1000);
    const s = await seedSession(r._id, t._id, { billPrintedAt: printedAt });
    await seedOrder(r._id, t._id, s._id, { status: 'received', createdAt: new Date() });
    assert.equal(await statusOf(r._id, t), 'received');
  });

  // Pins that `activeOrder` is the NEWEST active order. Swapping `.find()` for the
  // oldest active order — or for `latestOrder` — passes every other test in this
  // describe and silently breaks the rule: a genuine new round would hide behind a
  // bill printed before it.
  it('two live orders straddling the print: the newer one takes the tile back', async () => {
    const r = await seedRestaurant();
    const t = await seedTable(r._id);
    const printedAt = new Date(Date.now() - 10 * 60 * 1000);
    const s = await seedSession(r._id, t._id, { billPrintedAt: printedAt });
    await seedOrder(r._id, t._id, s._id, {
      status: 'received',
      createdAt: new Date(printedAt.getTime() - 20 * 60 * 1000),
    });
    await seedOrder(r._id, t._id, s._id, {
      status: 'received',
      createdAt: new Date(printedAt.getTime() + 5 * 60 * 1000),
    });
    assert.equal(await statusOf(r._id, t), 'received');
  });

  it('two live orders both predating the print: still bill_printed', async () => {
    const r = await seedRestaurant();
    const t = await seedTable(r._id);
    const printedAt = new Date();
    const s = await seedSession(r._id, t._id, { billPrintedAt: printedAt });
    await seedOrder(r._id, t._id, s._id, {
      status: 'received',
      createdAt: new Date(printedAt.getTime() - 30 * 60 * 1000),
    });
    await seedOrder(r._id, t._id, s._id, {
      status: 'preparing',
      createdAt: new Date(printedAt.getTime() - 5 * 60 * 1000),
    });
    assert.equal(await statusOf(r._id, t), 'bill_printed');
  });

  it('with no printed bill a live order still wins, as before', async () => {
    const r = await seedRestaurant();
    const t = await seedTable(r._id);
    const s = await seedSession(r._id, t._id);
    await seedOrder(r._id, t._id, s._id, { status: 'preparing' });
    assert.equal(await statusOf(r._id, t), 'preparing');
  });

  it('flag off: a live order predating the print still shows pending_bill behaviour', async () => {
    const r = await seedRestaurant({ tableBillStates: false });
    const t = await seedTable(r._id);
    const printedAt = new Date();
    const s = await seedSession(r._id, t._id, { billPrintedAt: printedAt });
    await seedOrder(r._id, t._id, s._id, {
      status: 'received',
      createdAt: new Date(printedAt.getTime() - 20 * 60 * 1000),
    });
    assert.equal(await statusOf(r._id, t), 'received');
  });
});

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

describe('a new round clears billPrintedAt', () => {
  let app, MenuItem, supertest;

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = process.env.PAYMENT_ENCRYPTION_KEY || 'a'.repeat(64);
    const express = (await import('express')).default;
    supertest = (await import('supertest')).default;
    MenuItem = (await import('../models/MenuItem.js')).default;
    const { createOrder, createManualOrder } = await import('./order.controller.js');
    const io = { to: () => ({ emit: () => {} }), of: () => ({ to: () => ({ emit: () => {} }) }) };
    app = express();
    app.use(express.json());
    // createOrder = customer app (unauthenticated); createManualOrder = the till.
    app.post('/test/orders', (req, _res, next) => { req.app.set('io', io); next(); }, createOrder);
    app.post('/test/:restaurantId/orders/manual', (req, _res, next) => {
      req.user = { id: 'test-owner', role: 'owner', restaurantId: req.params.restaurantId };
      req.app.set('io', io);
      next();
    }, createManualOrder);
    app.use((err, _req, res, _next) => res.status(err.status || 500).json({ error: err.message }));
  });

  // A table whose bill has been printed and is still in the customer's hand.
  async function seedPrintedBill() {
    const r = await seedRestaurant();
    const t = await seedTable(r._id);
    const s = await seedSession(r._id, t._id, { billPrintedAt: new Date() });
    await seedOrder(r._id, t._id, s._id);
    const menuItem = await MenuItem.create({
      restaurantId: r._id, name: 'Dose', price: 150, category: 'Dose', isAvailable: true,
    });
    assert.equal(await statusOf(r._id, t), 'bill_printed');
    return { r, t, s, menuItem };
  }

  async function printedAt(sessionId) {
    return (await TableSession.findById(sessionId).lean()).billPrintedAt;
  }

  it('punching an order into a session with billPrintedAt set unsets it', async () => {
    const { r, t, s, menuItem } = await seedPrintedBill();
    const res = await supertest(app)
      .post(`/test/${r._id}/orders/manual`)
      .send({ tableId: String(t._id), items: [{ menuItemId: String(menuItem._id), quantity: 1 }] });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(await printedAt(s._id), undefined);
  });

  it('the tile goes back to the live order status after that punch', async () => {
    const { r, t, menuItem } = await seedPrintedBill();
    const res = await supertest(app)
      .post(`/test/${r._id}/orders/manual`)
      .send({ tableId: String(t._id), items: [{ menuItemId: String(menuItem._id), quantity: 1 }] });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const placed = await Order.findById(res.body._id).lean();
    assert.equal(await statusOf(r._id, t), placed.status);
    assert.notEqual(placed.status, 'served');
  });

  it('punching through createOrder (the customer app path) also unsets billPrintedAt', async () => {
    const { r, t, s, menuItem } = await seedPrintedBill();
    const res = await supertest(app)
      .post('/test/orders')
      .send({
        restaurantId: String(r._id), tableToken: t.qrToken,
        items: [{ menuItemId: String(menuItem._id), quantity: 1, price: 150 }],
      });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(await printedAt(s._id), undefined);
  });

  it('a failing unset does not fail the punch (best-effort)', async () => {
    const { r, t, s, menuItem } = await seedPrintedBill();
    const log = mock.method(console, 'error', () => {});
    // Fail only the clear itself; every other TableSession.updateOne must still work.
    const realUpdateOne = TableSession.updateOne.bind(TableSession);
    const stub = mock.method(TableSession, 'updateOne', (filter, update, ...rest) => (
      update?.$unset?.billPrintedAt
        ? Promise.reject(new Error('boom'))
        : realUpdateOne(filter, update, ...rest)
    ));
    let res;
    try {
      res = await supertest(app)
        .post(`/test/${r._id}/orders/manual`)
        .send({ tableId: String(t._id), items: [{ menuItemId: String(menuItem._id), quantity: 1 }] });
    } finally {
      stub.mock.restore();
    }
    const logged = log.mock.calls.map((c) => c.arguments.join(' ')).join('\n');
    log.mock.restore();
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.ok(await Order.findById(res.body._id), 'order exists');
    assert.ok(await printedAt(s._id), 'stamp left in place');
    assert.match(logged, /\[createManualOrder\] clear billPrintedAt failed/);
    assert.doesNotMatch(logged, /async function|=>/);
    assert.match(logged, new RegExp(String(s._id)));
  });
});
