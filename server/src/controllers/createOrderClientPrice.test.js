/**
 * POST /api/v1/orders is mounted UNAUTHENTICATED — a diner scanning a table QR
 * has no login. Everything a diner sends must therefore be treated as hostile,
 * and prices must come from the menu, never the request body.
 *
 * A line with a name and price but no menuItemId used to bypass that and be
 * taken at face value, so anyone with a table token could order any dish at any
 * price. These pin the hole shut.
 */
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('createOrder — a diner cannot name their own price', () => {
  let mongoServer, app, Restaurant, Table, MenuItem, Order;
  let rid, tableId, itemId;

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    Table = (await import('../models/Table.js')).default;
    MenuItem = (await import('../models/MenuItem.js')).default;
    Order = (await import('../models/Order.js')).default;
    const { createOrder } = await import('./order.controller.js');
    await Order.init();
    app = express();
    app.use(express.json());
    // Mounted with NO auth middleware, exactly as app.js does it.
    app.post('/test/orders', (req, _res, next) => { req.app.set('io', null); next(); }, createOrder);
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await Promise.all([Restaurant.deleteMany({}), Table.deleteMany({}), MenuItem.deleteMany({}), Order.deleteMany({})]);
    const r = await Restaurant.create({
      name: 'Test', segment: 'restro',
      owner: { name: 'O', email: `o${Math.random()}@x.c`, phone: '1', passwordHash: 'h' },
      plan: { tier: 'growth', isActive: true },
    });
    rid = r._id.toString();
    const t = await Table.create({ restaurantId: rid, tableNumber: 1, qrToken: `tok_${Math.random()}`, isActive: true });
    tableId = t._id.toString();
    const mi = await MenuItem.create({ restaurantId: rid, name: 'Paneer Butter Masala', category: 'Main', price: 330, isAvailable: true });
    itemId = mi._id.toString();
  });

  const post = async (items) => {
    const res = await fetch(`http://localhost:${server.address().port}/test/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ restaurantId: rid, tableId, items }),
    });
    return { status: res.status, body: await res.json().catch(() => ({})) };
  };
  let server;
  before(async () => { server = app.listen(0); await new Promise((r) => server.once('listening', r)); });
  after(() => server?.close());

  test('REJECTS a line with a name and price but no menuItemId', async () => {
    const { status, body } = await post([{ name: 'Paneer Butter Masala', price: 0, quantity: 1 }]);
    assert.equal(status, 400);
    assert.match(body.error || '', /must reference a menu item/i);
    // and nothing was created
    assert.equal(await Order.countDocuments({ restaurantId: rid }), 0);
  });

  test('REJECTS even when the free line rides along with a real one', async () => {
    const { status } = await post([
      { menuItemId: itemId, quantity: 1 },
      { name: 'Free dessert', price: 0, quantity: 1 },
    ]);
    assert.equal(status, 400);
    assert.equal(await Order.countDocuments({ restaurantId: rid }), 0);
  });

  test('a normal line still works, and is priced from the MENU not the body', async () => {
    // 1 is sent as the price; the menu says 330. The menu must win.
    const { status } = await post([{ menuItemId: itemId, quantity: 2, price: 1 }]);
    assert.equal(status, 201);
    const order = await Order.findOne({ restaurantId: rid }).lean();
    assert.equal(order.items[0].price, 330);
    assert.equal(order.subtotal, 660);
  });
});
