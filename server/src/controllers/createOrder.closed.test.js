/**
 * TDD test: createOrder — closed-restaurant 403 gate.
 *
 * Seeds a MongoMemoryServer with:
 *   - A restaurant that is CLOSED for every day-of-week (closed: true on all entries)
 *   - A restaurant with no operatingHours (always open)
 *   - A MenuItem, Table, and TableSession for each restaurant
 *
 * Cases:
 *   1. Restaurant with all days marked `closed: true` → createOrder returns 403
 *      with { error: 'Restaurant is currently closed' }, and NO Order is persisted.
 *   2. Restaurant with NO operatingHours (always-open) → createOrder does NOT return 403
 *      (it may fail for other reasons, but the closed gate must not fire).
 *
 * Run:
 *   cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod \
 *   node --test --test-timeout=60000 src/controllers/createOrder.closed.test.js
 */

import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer;
let app;
let Restaurant, MenuItem, Table, TableSession, Order;

/** Build an operatingHours array with ALL 7 days marked closed: true. */
function allDaysClosed() {
  return [0, 1, 2, 3, 4, 5, 6].map((d) => ({
    dayOfWeek: d,
    opens: '09:00',
    closes: '22:00',
    closed: true,
  }));
}

describe('createOrder — closed-restaurant gate', () => {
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

    // Stub: no auth required for customer createOrder; inject io = null
    app.post('/test/orders', (req, _res, next) => {
      req.app.set('io', null);
      next();
    }, createOrder);

    // Global error handler (mirrors server pattern)
    app.use((err, _req, res, _next) => {
      res.status(err.status || 500).json({ error: err.message || 'Internal error' });
    });
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await Promise.all([
      Restaurant.deleteMany({}),
      MenuItem.deleteMany({}),
      Table.deleteMany({}),
      TableSession.deleteMany({}),
      Order.deleteMany({}),
    ]);
  });

  async function seedClosed() {
    const restaurant = await Restaurant.create({
      name: 'Closed Cafe',
      slug: 'closed-cafe-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8),
      owner: {
        name: 'Owner',
        email: 'owner-' + Math.random().toString(36).slice(2) + '@test.com',
        phone: '9999999999',
        passwordHash: 'hash',
      },
      plan: { tier: 'starter', isActive: true },
      settings: {
        operatingHours: allDaysClosed(),
        timezone: 'Asia/Kolkata',
      },
    });

    const menuItem = await MenuItem.create({
      restaurantId: restaurant._id,
      name: 'Chai',
      price: 30,
      category: 'Beverages',
      isAvailable: true,
    });

    const table = await Table.create({
      restaurantId: restaurant._id,
      tableNumber: 1,
      qrToken: 'qr-closed-' + Math.random().toString(36).slice(2),
    });

    await TableSession.create({
      restaurantId: restaurant._id,
      tableId: table._id,
      startedAt: new Date(),
    });

    return { restaurant, menuItem, table };
  }

  async function seedOpen() {
    const restaurant = await Restaurant.create({
      name: 'Open Cafe',
      slug: 'open-cafe-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8),
      owner: {
        name: 'Owner',
        email: 'owner-' + Math.random().toString(36).slice(2) + '@test.com',
        phone: '9999999998',
        passwordHash: 'hash',
      },
      plan: { tier: 'starter', isActive: true },
      settings: {
        // no operatingHours → always open
      },
    });

    const menuItem = await MenuItem.create({
      restaurantId: restaurant._id,
      name: 'Coffee',
      price: 50,
      category: 'Beverages',
      isAvailable: true,
    });

    const table = await Table.create({
      restaurantId: restaurant._id,
      tableNumber: 1,
      qrToken: 'qr-open-' + Math.random().toString(36).slice(2),
    });

    await TableSession.create({
      restaurantId: restaurant._id,
      tableId: table._id,
      startedAt: new Date(),
    });

    return { restaurant, menuItem, table };
  }

  it('returns 403 when restaurant is closed (all days closed: true)', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, menuItem, table } = await seedClosed();

    const res = await supertest(app)
      .post('/test/orders')
      .send({
        restaurantId: restaurant._id.toString(),
        tableToken: table.qrToken,
        items: [{ menuItemId: menuItem._id.toString(), quantity: 1, price: 30 }],
      });

    assert.equal(
      res.status,
      403,
      `Expected 403 for closed restaurant, got ${res.status}: ${JSON.stringify(res.body)}`
    );
    assert.match(
      res.body.error || '',
      /closed/i,
      `Expected error to mention "closed", got: ${JSON.stringify(res.body)}`
    );

    // No order should have been created
    const orderCount = await Order.countDocuments({ restaurantId: restaurant._id });
    assert.equal(orderCount, 0, 'No order should be persisted when restaurant is closed');
  });

  it('does NOT return 403 when restaurant has no operatingHours (always open)', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, menuItem, table } = await seedOpen();

    const res = await supertest(app)
      .post('/test/orders')
      .send({
        restaurantId: restaurant._id.toString(),
        tableToken: table.qrToken,
        items: [{ menuItemId: menuItem._id.toString(), quantity: 1, price: 50 }],
      });

    // Should NOT be 403 (closed gate). It may fail for other reasons (e.g. 400
    // for missing session or different validation), but must not be the closed-gate 403.
    assert.notEqual(
      res.status,
      403,
      `Closed gate must not fire for always-open restaurant (no operatingHours). Got: ${JSON.stringify(res.body)}`
    );
    // And if it IS 403, ensure it's not because of the closed gate
    if (res.status === 403) {
      assert.doesNotMatch(
        res.body.error || '',
        /closed/i,
        `Got 403 with "closed" error on always-open restaurant: ${JSON.stringify(res.body)}`
      );
    }
  });
});
