/**
 * A station can claim a whole menu CATEGORY, but the resolver only ever sees an
 * order LINE — and a line carried no category, so a category station could never
 * have matched anything. This pins the snapshot: whichever way an order is
 * punched, the line records the category it was ordered from.
 *
 * It is a snapshot on purpose. Recategorising a dish tomorrow must not re-route
 * the tickets already cooking, exactly as renaming it does not rewrite them.
 *
 * Run:
 *   cd server && node --test src/controllers/stationCategorySnapshot.test.js
 */
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

import { splitKotByPrinter } from '../utils/kotRouting.js';

let mongoServer, publicApp, staffApp;
let Restaurant, Table, MenuItem, TableSession, Order;
let rid, table, latte;

describe('the order line records the category it was punched from', () => {
  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    process.env.JWT_SECRET = 'test-secret-long-enough-for-jwt-signing-32chars';
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    Table = (await import('../models/Table.js')).default;
    MenuItem = (await import('../models/MenuItem.js')).default;
    TableSession = (await import('../models/TableSession.js')).default;
    Order = (await import('../models/Order.js')).default;
    await Order.init();

    const { createOrder, createManualOrder } = await import('./order.controller.js');

    publicApp = express();
    publicApp.use(express.json());
    publicApp.post('/test/orders', (req, _res, next) => { req.app.set('io', null); next(); }, createOrder);
    publicApp.use((err, _req, res, _next) => res.status(err.status || 500).json({ error: err.message }));

    staffApp = express();
    staffApp.use(express.json());
    staffApp.post('/test/:restaurantId/orders/manual', (req, _res, next) => {
      req.user = { id: 'staff-1', role: 'owner', restaurantId: req.params.restaurantId };
      req.app.set('io', null);
      next();
    }, createManualOrder);
    staffApp.use((err, _req, res, _next) => res.status(err.status || 500).json({ error: err.message }));
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await Promise.all([
      Restaurant.deleteMany({}), Table.deleteMany({}), MenuItem.deleteMany({}),
      TableSession.deleteMany({}), Order.deleteMany({}),
    ]);

    const restaurant = await Restaurant.create({
      name: 'Station Snapshot Cafe',
      slug: 'station-snap-' + Date.now(),
      owner: { name: 'Owner', email: `owner-${Date.now()}@test.com`, phone: '9999999999', passwordHash: 'h' },
      plan: { tier: 'starter', isActive: true },
      settings: { timezone: 'Asia/Kolkata', gstRatePercent: 0 },
    });
    rid = restaurant._id.toString();

    table = await Table.create({
      restaurantId: rid, tableNumber: 1, label: 'T1', tableType: 'dine_in',
      isActive: true, qrToken: `snap-${Date.now()}`,
    });

    // Course 5 like nearly every cafe dish — the course cannot distinguish it,
    // which is exactly why the category has to travel with the line.
    latte = await MenuItem.create({
      restaurantId: rid, name: 'Latte', price: 120, isAvailable: true,
      category: 'Hot Coffee', courseOrder: 5,
    });
  });

  it('createOrder (customer PWA) stamps the category on the line', async () => {
    const { default: supertest } = await import('supertest');
    const res = await supertest(publicApp).post('/test/orders').send({
      restaurantId: rid,
      tableId: table._id.toString(),
      orderType: 'dine_in',
      items: [{ menuItemId: latte._id.toString(), quantity: 1 }],
    });

    assert.equal(res.status, 201, `Expected 201, got ${res.status}: ${JSON.stringify(res.body)}`);
    assert.equal(res.body.items[0].category, 'Hot Coffee');
  });

  it('createManualOrder (staff punch) stamps the category on the line', async () => {
    const { default: supertest } = await import('supertest');
    const res = await supertest(staffApp).post(`/test/${rid}/orders/manual`).send({
      orderType: 'counter',
      items: [{ menuItemId: latte._id.toString(), quantity: 1 }],
    });

    assert.equal(res.status, 201, `Expected 201, got ${res.status}: ${JSON.stringify(res.body)}`);
    assert.equal(res.body.items[0].category, 'Hot Coffee');
  });

  it('the category survives the Order schema — strict mode does not drop it', async () => {
    // The response is built in memory; only a re-read proves the field is
    // actually stored. `externalItemId` was lost exactly this way.
    const { default: supertest } = await import('supertest');
    const res = await supertest(staffApp).post(`/test/${rid}/orders/manual`).send({
      orderType: 'counter',
      items: [{ menuItemId: latte._id.toString(), quantity: 1 }],
    });
    assert.equal(res.status, 201);

    const stored = await Order.findById(res.body._id).lean();
    assert.equal(stored.items[0].category, 'Hot Coffee');
  });

  it('a category station routes the punched line to its own printer', async () => {
    // The point of the whole change: two dishes on the same course 5, split by
    // category onto two tickets.
    const tea = await MenuItem.create({
      restaurantId: rid, name: 'Masala Chai', price: 40, isAvailable: true,
      category: 'Tea', courseOrder: 5,
    });
    const { default: supertest } = await import('supertest');
    const res = await supertest(staffApp).post(`/test/${rid}/orders/manual`).send({
      orderType: 'counter',
      items: [
        { menuItemId: latte._id.toString(), quantity: 1 },
        { menuItemId: tea._id.toString(), quantity: 2 },
      ],
    });
    assert.equal(res.status, 201);

    const stored = await Order.findById(res.body._id).lean();
    const stations = [
      { name: 'Coffee', courseOrders: [], categories: ['Hot Coffee'], menuItemIds: [], printerKey: 'kot-coffee' },
      { name: 'Tea Counter', courseOrders: [], categories: ['Tea'], menuItemIds: [], printerKey: 'kot-tea' },
    ];
    const groups = splitKotByPrinter(stored.items, stations);
    const byKey = Object.fromEntries(groups.map((g) => [g.printerKey, g.items.map((i) => i.name)]));
    assert.deepEqual(byKey['kot-coffee'], ['Latte']);
    assert.deepEqual(byKey['kot-tea'], ['Masala Chai']);
  });
});
