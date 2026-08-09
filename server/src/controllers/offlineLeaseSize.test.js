/**
 * A lease permanently reserves its block — live orders skip those numbers whether
 * the device uses them or not. A flat 200 made a cafe doing 8 orders/day jump its
 * customer-facing "Order #" from 15 to 216 the moment a device armed offline mode.
 * The block is now sized to the outlet's own volume.
 */
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import request from 'supertest';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('dispenseLeases — block sized to the outlet', () => {
  let mongoServer, app, Restaurant, Order, DailyCounter, restaurant;

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    Order = (await import('../models/Order.js')).default;
    DailyCounter = (await import('../models/DailyCounter.js')).default;
    const { dispenseLeases } = await import('./offline.controller.js');
    await Order.init();
    app = express();
    app.use(express.json());
    app.post('/test/:restaurantId/offline/leases', (req, _res, next) => {
      req.user = { id: 'u', role: 'owner', restaurantId: req.params.restaurantId };
      next();
    }, dispenseLeases);
  });

  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

  beforeEach(async () => {
    await Promise.all([Restaurant.deleteMany({}), Order.deleteMany({}), DailyCounter.deleteMany({})]);
    restaurant = await Restaurant.create({
      name: 'Lease Cafe',
      slug: 'lease-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8),
      orderType: 'delivery',
      owner: { name: 'O', email: `o${Math.random().toString(36).slice(2)}@x.com`, phone: '0000000000', passwordHash: 'h' },
      plan: { tier: 'starter', isActive: true },
      settings: { timezone: 'Asia/Kolkata', businessDayStart: '07:00' },
    });
  });

  const lease = (body = {}) =>
    request(app).post(`/test/${restaurant._id}/offline/leases`).send({ deviceId: 'dev-1', ...body });

  /** n orders spread over the last few days, m of them on the busiest day. */
  async function seedOrders(perDay) {
    let seq = 0;
    const docs = [];
    perDay.forEach((count, dayIdx) => {
      const when = new Date(Date.now() - dayIdx * 24 * 60 * 60 * 1000);
      for (let i = 0; i < count; i += 1) {
        docs.push({
          restaurantId: restaurant._id, orderType: 'counter', tableType: 'counter',
          orderNumber: `ORD-${String(++seq).padStart(4, '0')}`, tokenNumber: seq,
          status: 'served', subtotal: 100, total: 100, createdAt: when,
          items: [{ name: 'X', quantity: 1, price: 100 }],
        });
      }
    });
    await Order.insertMany(docs);
  }

  test('a quiet cafe gets a small block, not 200', async () => {
    await seedOrders([8, 6, 5, 8]); // busiest day = 8
    const res = await lease();
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.size, 25, 'floor of 25 covers a quiet outlet comfortably');
    assert.ok(res.body.size < 200, 'nothing like the old flat 200');
  });

  test('a busy outlet still gets headroom over its busiest day', async () => {
    await seedOrders([120, 40, 30]); // busiest day = 120 → 120 × 1.5
    const res = await lease();
    assert.equal(res.status, 201);
    assert.equal(res.body.size, 180);
  });

  test('an outlet with no history gets the fallback', async () => {
    const res = await lease();
    assert.equal(res.status, 201);
    assert.equal(res.body.size, 50);
  });

  test('an explicit size still wins, capped at the maximum', async () => {
    await seedOrders([8]);
    assert.equal((await lease({ size: 10 })).body.size, 10);
    assert.equal((await lease({ size: 9999 })).body.size, 500, 'capped at MAX_LEASE_SIZE');
  });

  test('token range is reserved on the SAME business-day counter live orders use', async () => {
    const { getNextToken } = await import('../services/token.service.js');
    const { businessDayOffsetMinutes } = await import('../utils/operatingHours.js');
    const offset = businessDayOffsetMinutes(restaurant);

    const first = await getNextToken(restaurant._id, 'Asia/Kolkata', offset);
    const res = await lease({ size: 10 });
    const next = await getNextToken(restaurant._id, 'Asia/Kolkata', offset);

    assert.equal(res.body.tokenNumberRange.start, first + 1, 'lease starts right after the live token');
    assert.equal(res.body.tokenNumberRange.end, first + 10);
    assert.equal(next, first + 11, 'the next live token clears the leased block — no overlap');
  });

  test('the leased order range starts past every existing order', async () => {
    await seedOrders([3]); // ORD-0001..0003
    const res = await lease({ size: 5 });
    assert.equal(res.body.orderNumberRange.start, 4);
    assert.equal(res.body.orderNumberRange.end, 8);
  });
});
