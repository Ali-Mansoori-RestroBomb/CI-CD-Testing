/**
 * K1 (#174) — settling a bill closes the session's open chef-queue entries.
 * Run: cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod \
 *   node --test --test-timeout=60000 src/controllers/billingClosesChefQueue.test.js
 */
import { describe, test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('billing closes the chef queue', () => {
  let mem, app, Restaurant, Table, TableSession, Order, ChefQueueEntry, queue, supertest;

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mem = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mem.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    Table = (await import('../models/Table.js')).default;
    TableSession = (await import('../models/TableSession.js')).default;
    Order = (await import('../models/Order.js')).default;
    ChefQueueEntry = (await import('../models/ChefQueueEntry.js')).default;
    await Order.init();
    await ChefQueueEntry.createIndexes();
    ({ default: supertest } = await import('supertest'));
    const { getChefQueue } = await import('../services/kitchen/chefQueue.instance.js');
    queue = getChefQueue();
    const { markBillDone, closeSession } = await import('./table.controller.js');
    const { settleCounterOrder } = await import('./order.controller.js');
    app = express();
    app.use(express.json());
    const auth = (req, _res, next) => {
      req.user = { id: new mongoose.Types.ObjectId().toString(), name: 'O', role: 'owner', restaurantId: req.params.restaurantId };
      req.app.set('io', null);
      next();
    };
    app.post('/t/:restaurantId/tables/:tableId/bill-done', auth, markBillDone);
    app.post('/t/:restaurantId/tables/:tableId/close-session', auth, closeSession);
    app.post('/s/:restaurantId/orders/:orderId/settle', auth, settleCounterOrder);
  });
  after(async () => { await mongoose.disconnect(); await mem.stop(); });
  beforeEach(async () => {
    for (const c of Object.values(mongoose.connection.collections)) await c.deleteMany({});
  });

  const chef = () => String(new mongoose.Types.ObjectId());
  const waitFor = async (fn) => {
    for (let i = 0; i < 50; i++) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 40)); }
    return false;
  };
  const seedRestaurant = (flags = {}) => Restaurant.create({
    name: 'BQ', slug: 'bq-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7), orderType: 'dine_in',
    owner: { name: 'O', email: 'o-' + Math.random().toString(36).slice(2) + '@x.com', phone: '0', passwordHash: 'h' },
    plan: { tier: 'growth', isActive: true }, settings: { gstRatePercent: 0, printerType: 'none' }, flags,
  });

  async function dineInSession(flags, status) {
    const restaurant = await seedRestaurant(flags);
    const table = await Table.create({ restaurantId: restaurant._id, tableNumber: 3, qrToken: 'qr-' + Math.random().toString(36).slice(2) });
    const session = await TableSession.create({ restaurantId: restaurant._id, tableId: table._id, startedAt: new Date() });
    const orders = [];
    for (const price of [100, 200]) {
      orders.push(await Order.create({
        restaurantId: restaurant._id, tableId: table._id, sessionId: session._id, orderType: 'dine_in', status,
        items: [{ name: 'Item', price, quantity: 1 }], subtotal: price, total: price,
      }));
    }
    return { restaurant, table, orders };
  }
  const closedAll = async (ids) => (await Promise.all(ids.map(async (id) => {
    const rows = await ChefQueueEntry.find({ orderId: id }).lean();
    return rows.length > 0 && rows.every((r) => r.state === 'done');
  }))).every(Boolean);

  async function enqueueFor(restaurant, orders) {
    const c = chef();
    for (const o of orders) {
      await queue.enqueue({ restaurantId: String(restaurant._id), chefId: c, orderId: String(o._id), stationName: 'Tandoor', items: [], label: 'T3' });
    }
  }

  test('markBillDone closes every order of the session', async () => {
    const { restaurant, table, orders } = await dineInSession({}, 'served');
    await enqueueFor(restaurant, orders);
    const res = await supertest(app).post(`/t/${restaurant._id}/tables/${table._id}/bill-done`).send({ paymentMethod: 'cash', print: false });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.ok(await waitFor(() => closedAll(orders.map((o) => o._id))), 'entries closed');
  });

  test('markBillDone closes entries on the spot-map auto-serve branch too', async () => {
    const { restaurant, table, orders } = await dineInSession({ spotMapOrdering: true }, 'preparing');
    await enqueueFor(restaurant, orders);
    const res = await supertest(app).post(`/t/${restaurant._id}/tables/${table._id}/bill-done`).send({ paymentMethod: 'cash', print: false });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal((await Order.findById(orders[0]._id).lean()).status, 'served');
    assert.ok(await waitFor(() => closedAll(orders.map((o) => o._id))), 'entries closed');
  });

  test('closeSession closes every order of the session', async () => {
    const { restaurant, table, orders } = await dineInSession({}, 'served');
    await enqueueFor(restaurant, orders);
    const res = await supertest(app).post(`/t/${restaurant._id}/tables/${table._id}/close-session`).send({});
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.ok(await waitFor(() => closedAll(orders.map((o) => o._id))), 'entries closed');
  });

  test('settleCounterOrder closes the order\'s entries', async () => {
    const restaurant = await seedRestaurant();
    const order = await Order.create({
      restaurantId: restaurant._id, orderType: 'counter', tableType: 'counter', status: 'received',
      items: [{ name: 'Burger', price: 200, quantity: 2, originalPrice: 200 }], subtotal: 400, total: 400, charges: [],
    });
    await enqueueFor(restaurant, [order]);
    const res = await supertest(app).post(`/s/${restaurant._id}/orders/${order._id}/settle`).send({ paymentMethod: 'cash', print: false });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.ok(await waitFor(() => closedAll([order._id])), 'entries closed');
  });
});
