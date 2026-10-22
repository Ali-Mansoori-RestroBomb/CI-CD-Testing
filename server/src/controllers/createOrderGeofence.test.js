/**
 * 9 Teas #15 (2026-10-23): people photograph a table QR and order from anywhere.
 * With flags.pwaGeofence the server refuses an order whose phone is PROVABLY
 * outside the store's fence (distance − GPS accuracy > fence, the same rule as
 * staff self-marking), lets one with no location through flagged 'no_location'
 * for staff to check, and skips the check for a store with no location on file.
 *
 * Run: cd server && node --test src/controllers/createOrderGeofence.test.js
 */
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

// 9 Teas Cafe, Bhayander — [lng, lat] as stored.
const SHOP = { lng: 72.86213610207359, lat: 19.30666424353248 };
// ~10 km north (0.09° latitude ≈ 10 km).
const FAR = { lat: SHOP.lat + 0.09, lng: SHOP.lng };
// ~200 m north (0.0018° latitude ≈ 200 m).
const NEAR_200M = { lat: SHOP.lat + 0.0018, lng: SHOP.lng };
// ~400 m north.
const AWAY_400M = { lat: SHOP.lat + 0.0036, lng: SHOP.lng };

let mongoServer;
let app;
let Restaurant, MenuItem, Table, TableSession, Order;

const emitCalls = [];
const mockIo = {
  to: (room) => ({
    emit: (event, payload) => {
      emitCalls.push({ room, event, payload });
    },
  }),
};

describe('createOrder — location check (flags.pwaGeofence)', () => {
  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());

    Restaurant = (await import('../models/Restaurant.js')).default;
    MenuItem = (await import('../models/MenuItem.js')).default;
    Table = (await import('../models/Table.js')).default;
    TableSession = (await import('../models/TableSession.js')).default;
    Order = (await import('../models/Order.js')).default;

    const { createOrder } = await import('./order.controller.js');
    await Order.init();

    app = express();
    app.use(express.json());

    // Inject mock io so we can spy on emits
    app.post('/test/orders', (req, _res, next) => {
      req.app.set('io', mockIo);
      next();
    }, createOrder);

    // Global error handler
    app.use((err, _req, res, _next) => {
      res.status(err.status || 500).json({ error: err.message || 'Internal error' });
    });
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    emitCalls.length = 0;
    await Promise.all([
      Restaurant.deleteMany({}),
      MenuItem.deleteMany({}),
      Table.deleteMany({}),
      TableSession.deleteMany({}),
      Order.deleteMany({}),
    ]);
  });

  async function seed({ geofence = true, withLocation = true, fenceMeters } = {}) {
    const suffix = Date.now() + '-' + Math.random().toString(36).slice(2, 8);
    const restaurant = await Restaurant.create({
      name: '9 Teas Test',
      slug: 'geo-' + suffix,
      owner: { name: 'Owner', email: 'geo-' + suffix + '@test.com', phone: '9999999999', passwordHash: 'hash' },
      plan: { tier: 'starter', isActive: true },
      ...(withLocation ? { location: { type: 'Point', coordinates: [SHOP.lng, SHOP.lat] } } : {}),
      flags: { pwaGeofence: geofence },
      ...(fenceMeters ? { settings: { pwaGeofenceMeters: fenceMeters } } : {}),
    });
    const menuItem = await MenuItem.create({ restaurantId: restaurant._id, name: 'Chai', price: 30, category: 'Tea', isAvailable: true });
    const table = await Table.create({ restaurantId: restaurant._id, tableNumber: 1, qrToken: 'qr-' + suffix });
    await TableSession.create({ restaurantId: restaurant._id, tableId: table._id, startedAt: new Date() });
    return { restaurant, menuItem, table };
  }

  async function place(seeded, customerLocation) {
    const { default: supertest } = await import('supertest');
    return supertest(app).post('/test/orders').send({
      restaurantId: seeded.restaurant._id.toString(),
      tableToken: seeded.table.qrToken,
      items: [{ menuItemId: seeded.menuItem._id.toString(), quantity: 1, price: 30 }],
      ...(customerLocation ? { customerLocation } : {}),
    });
  }

  it('refuses an order placed ~10 km away, and creates nothing', async () => {
    const s = await seed();
    const res = await place(s, { lat: FAR.lat, lng: FAR.lng, accuracy: 30 });
    assert.equal(res.status, 403, JSON.stringify(res.body));
    assert.equal(res.body.error, 'TOO_FAR');
    assert.match(res.body.message, /at 9 Teas Test/);
    assert.equal(await Order.countDocuments({ restaurantId: s.restaurant._id }), 0);
  });

  it('accepts an order placed at the shop and records the check', async () => {
    const s = await seed();
    const res = await place(s, { lat: SHOP.lat, lng: SHOP.lng, accuracy: 25 });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const o = await Order.findById(res.body._id).lean();
    assert.equal(o.locationCheck.verdict, 'ok');
    assert.ok(o.locationCheck.distanceMeters < 5);
  });

  it('never refuses someone the GPS error could put inside (200 m off, ±80 m, 150 m fence)', async () => {
    const s = await seed();
    const res = await place(s, { lat: NEAR_200M.lat, lng: NEAR_200M.lng, accuracy: 80 });
    assert.equal(res.status, 201, JSON.stringify(res.body));
  });

  it('lets an order with no location through, flagged no_location for staff', async () => {
    const s = await seed();
    const res = await place(s, null);
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const o = await Order.findById(res.body._id).lean();
    assert.equal(o.locationCheck.verdict, 'no_location');
  });

  it('uses the store\'s own fence size (400 m away passes a 500 m fence)', async () => {
    const s = await seed({ fenceMeters: 500 });
    const res = await place(s, { lat: AWAY_400M.lat, lng: AWAY_400M.lng, accuracy: 10 });
    assert.equal(res.status, 201, JSON.stringify(res.body));
  });

  it('does nothing at a store without the switch — even from 10 km', async () => {
    const s = await seed({ geofence: false });
    const res = await place(s, { lat: FAR.lat, lng: FAR.lng, accuracy: 30 });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const o = await Order.findById(res.body._id).lean();
    assert.equal(o.locationCheck, undefined);
  });

  it('skips the check for a store with no location on file', async () => {
    const s = await seed({ withLocation: false });
    const res = await place(s, { lat: FAR.lat, lng: FAR.lng, accuracy: 30 });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const o = await Order.findById(res.body._id).lean();
    assert.equal(o.locationCheck, undefined);
  });
});
