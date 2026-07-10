// Owner order summaries must count ONE order per bill (dine-in rounds sharing a
// TableSession collapse to one) and must EXCLUDE cancelled/rejected orders from both the
// count and the revenue — so the Orders page and the Dashboard today-summary agree.
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('order summaries — bill-level count + cancelled exclusion', () => {
  let mongoServer, app, Restaurant, Order;

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    Order = (await import('../models/Order.js')).default;
    await Order.init();
    const { ordersSummary } = await import('./order.controller.js');
    const { getTodaySummary } = await import('./todayReport.controller.js');
    app = express();
    app.use(express.json());
    const auth = (req, _res, next) => {
      req.user = { id: 'owner', role: 'owner', restaurantId: req.params.restaurantId };
      req.app.set('io', null);
      next();
    };
    app.get('/test/:restaurantId/summary', auth, ordersSummary);
    app.get('/test/:restaurantId/today', auth, getTodaySummary);
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  let restaurant;
  beforeEach(async () => {
    await Promise.all([Restaurant.deleteMany({}), Order.deleteMany({})]);
    restaurant = await Restaurant.create({
      name: 'Rollup Cafe',
      slug: 'rollup-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8),
      orderType: 'delivery',
      owner: { name: 'O', email: 'o-' + Math.random().toString(36).slice(2) + '@x.com', phone: '0', passwordHash: 'h' },
      plan: { tier: 'starter', isActive: true },
      settings: { gstRatePercent: 0, timezone: 'Asia/Kolkata' },
    });
  });

  async function seedScenario() {
    const rid = restaurant._id;
    const S1 = new mongoose.Types.ObjectId();
    const S2 = new mongoose.Types.ObjectId();
    const S3 = new mongoose.Types.ObjectId();
    const mk = (o) => Order.create({ restaurantId: rid, source: 'direct', ...o });
    // Bill A — dine-in, 2 served rounds in one session → 1 bill, revenue 240.
    await mk({ orderType: 'dine_in', tableType: 'dine_in', sessionId: S1, status: 'served', subtotal: 140, total: 140, items: [{ name: 'Momo', quantity: 1, price: 140 }] });
    await mk({ orderType: 'dine_in', tableType: 'dine_in', sessionId: S1, status: 'served', subtotal: 100, total: 100, items: [{ name: 'Chai', quantity: 1, price: 100 }] });
    // Bill B — dine-in, 1 served + 1 cancelled round → 1 live bill, revenue 140 (cancelled excluded).
    await mk({ orderType: 'dine_in', tableType: 'dine_in', sessionId: S2, status: 'served', subtotal: 140, total: 140, items: [{ name: 'Momo', quantity: 1, price: 140 }] });
    await mk({ orderType: 'dine_in', tableType: 'dine_in', sessionId: S2, status: 'cancelled', subtotal: 140, total: 140, items: [] });
    // Bill C — counter order, no session → its own bill, revenue 200.
    await mk({ orderType: 'counter', tableType: 'counter', status: 'served', subtotal: 200, total: 200, items: [{ name: 'Combo', quantity: 1, price: 200 }] });
    // Bill D — dine-in, single cancelled round → fully voided, excluded from live count/revenue.
    await mk({ orderType: 'dine_in', tableType: 'dine_in', sessionId: S3, status: 'cancelled', subtotal: 90, total: 90, items: [] });
  }

  test('ordersSummary: 3 bills (not 6 rounds), revenue excludes cancelled', async () => {
    const { default: supertest } = await import('supertest');
    await seedScenario();
    const res = await supertest(app).get(`/test/${restaurant._id}/summary`);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.totalOrders, 3, 'one order per bill: S1, S2, counter (D fully-cancelled excluded)');
    assert.equal(res.body.totalRevenue, 580, '240 + 140 + 200 (cancelled rounds excluded)');
    assert.equal(res.body.countsByTab.dine_in, 2, 'two dine-in bills');
    assert.equal(res.body.countsByTab.counter, 1, 'one counter bill');
    assert.equal(res.body.avgOrderValue, Math.round((580 / 3) * 100) / 100);
  });

  test('getTodaySummary: same bill-level orders + revenue, cancelled broken out (round-level)', async () => {
    const { default: supertest } = await import('supertest');
    await seedScenario();
    // A 3-day window (yesterday..tomorrow) reliably contains "now" regardless of TZ/offset.
    const ymd = (d) => d.toISOString().slice(0, 10);
    const now = new Date();
    const y = new Date(now); y.setUTCDate(now.getUTCDate() - 1);
    const t = new Date(now); t.setUTCDate(now.getUTCDate() + 1);
    const res = await supertest(app).get(`/test/${restaurant._id}/today?from=${ymd(y)}&to=${ymd(t)}`);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.totals.orders, 3, 'bill-level order count matches the Orders page');
    assert.equal(res.body.totals.revenue, 580, 'revenue excludes cancelled rounds');
    assert.equal(res.body.totals.cancelled, 2, 'cancelled rounds counted (B2 + D1)');
    assert.equal(res.body.totals.cancelledAmount, 230, '140 + 90 voided');
    assert.equal(res.body.byChannel.dine_in.orders, 2, 'dine-in channel counts bills, not rounds');
    assert.equal(res.body.byChannel.counter.orders, 1);
  });
});
