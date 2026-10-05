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
    const { ordersSummary, listOrders } = await import('./order.controller.js');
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
    app.get('/test/:restaurantId/orders', auth, listOrders);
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
    const now = new Date();
    const paid = { status: 'paid', paidAt: now };
    const mk = (o) => Order.create({ restaurantId: rid, source: 'direct', createdAt: now, ...o });
    // Bill A — dine-in, 2 served + SETTLED rounds in one session → 1 bill, revenue 240.
    await mk({ orderType: 'dine_in', tableType: 'dine_in', sessionId: S1, status: 'served', subtotal: 140, total: 140, payment: paid, items: [{ name: 'Momo', quantity: 1, price: 140 }] });
    await mk({ orderType: 'dine_in', tableType: 'dine_in', sessionId: S1, status: 'served', subtotal: 100, total: 100, payment: paid, items: [{ name: 'Chai', quantity: 1, price: 100 }] });
    // Bill B — dine-in, 1 served+settled + 1 cancelled round → 1 live bill, revenue 140 (cancelled excluded).
    await mk({ orderType: 'dine_in', tableType: 'dine_in', sessionId: S2, status: 'served', subtotal: 140, total: 140, payment: paid, items: [{ name: 'Momo', quantity: 1, price: 140 }] });
    await mk({ orderType: 'dine_in', tableType: 'dine_in', sessionId: S2, status: 'cancelled', subtotal: 140, total: 140, items: [] });
    // Bill C — counter order, no session, settled → its own bill, revenue 200.
    await mk({ orderType: 'counter', tableType: 'counter', status: 'served', subtotal: 200, total: 200, payment: paid, items: [{ name: 'Combo', quantity: 1, price: 200 }] });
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

  test('ordersSummary: countsByAction buckets every status for the action bar', async () => {
    const { default: supertest } = await import('supertest');
    const rid = restaurant._id;
    const mk = (o) => Order.create({ restaurantId: rid, source: 'direct', orderType: 'counter', tableType: 'counter', ...o });
    await mk({ status: 'pending_approval', total: 100, items: [] });
    await mk({ status: 'preparing', total: 100, items: [] });
    await mk({ status: 'received', total: 100, items: [] });
    await mk({ status: 'ready', total: 100, items: [] });
    await mk({ status: 'out_for_delivery', orderType: 'delivery', total: 100, items: [] });
    await mk({ status: 'served', total: 100, payment: { status: 'paid' }, items: [] });   // settled → not to_settle
    await mk({ status: 'served', total: 100, items: [] });                                  // unsettled → to_settle
    await mk({ status: 'cancelled', total: 100, items: [] });
    await mk({ status: 'rejected', total: 100, items: [] });

    const res = await supertest(app).get(`/test/${rid}/summary`);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const c = res.body.countsByAction;
    assert.equal(c.needs_approval, 1);
    assert.equal(c.in_kitchen, 2, 'received + preparing');
    assert.equal(c.ready, 1);
    assert.equal(c.out_for_delivery, 1);
    assert.equal(c.to_settle, 1, 'served + not paid');
    assert.equal(c.cancelled, 2, 'cancelled + rejected');
  });

  test('ordersSummary: a running table contributes nothing until settled', async () => {
    const { default: supertest } = await import('supertest');
    const rid = restaurant._id;
    await Order.create({
      restaurantId: rid, source: 'direct', orderType: 'dine_in', tableType: 'dine_in',
      status: 'served', total: 999, items: [{ name: 'X', quantity: 1, price: 999 }],
      // no payment.status — still running
    });
    const res = await supertest(app).get(`/test/${rid}/summary`);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.totalOrders, 0);
    assert.equal(res.body.totalRevenue, 0);
    assert.equal(res.body.countsByAction.to_settle, 1, 'still surfaced as needing settlement');
  });

  test('ordersSummary: list counts include unsettled bills, a table\'s rounds once — header/tabs basis', async () => {
    const { default: supertest } = await import('supertest');
    const rid = restaurant._id;
    const S = new mongoose.Types.ObjectId();
    const now = new Date();
    await Order.create([
      // A running dine-in table punched twice (Fast POS re-punch): 2 rounds, 1 bill, unpaid.
      { restaurantId: rid, source: 'direct', orderType: 'dine_in', tableType: 'dine_in', sessionId: S, status: 'received', total: 126, createdAt: now, items: [{ name: 'A', quantity: 1, price: 120 }] },
      { restaurantId: rid, source: 'direct', orderType: 'dine_in', tableType: 'dine_in', sessionId: S, status: 'received', total: 189, createdAt: now, items: [{ name: 'B', quantity: 1, price: 180 }] },
      // Two settled counter bills.
      { restaurantId: rid, source: 'direct', orderType: 'counter', tableType: 'counter', status: 'served', total: 231, createdAt: now, payment: { status: 'paid', paidAt: now }, items: [{ name: 'C', quantity: 1, price: 220 }] },
      { restaurantId: rid, source: 'direct', orderType: 'counter', tableType: 'counter', status: 'served', total: 189, createdAt: now, payment: { status: 'paid', paidAt: now }, items: [{ name: 'D', quantity: 1, price: 180 }] },
    ]);
    const res = await supertest(app).get(`/test/${rid}/summary`);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    // Revenue basis unchanged: only the 2 settled bills.
    assert.equal(res.body.totalOrders, 2);
    assert.equal(res.body.countsByTab.dine_in, 0);
    // What the list shows: 3 bills, the table once.
    assert.equal(res.body.listTotal, 3);
    assert.equal(res.body.listCountsByTab.all, 3);
    assert.equal(res.body.listCountsByTab.dine_in, 1);
    assert.equal(res.body.listCountsByTab.counter, 2);
  });

  /**
   * A bill straddling midnight counts on the day its TOKEN belongs to, so the
   * revenue always lands on the same day as the number printed on the bill.
   * Reported live on Jalaram: six tables carried over from the previous night
   * kept yesterday's numbers (#206-#211) but settled after midnight, so dating
   * purely by payment.paidAt filed ₹9,779 under today while every order list
   * still showed them as yesterday's — the owner's tally of today's tokens
   * could never reconcile with the dashboard.
   */
  async function seedStraddlingBill(rid, { boundary, tokenNumber, tokenMintedAt }) {
    const sessionId = new mongoose.Types.ObjectId();
    const paidAt = new Date(boundary.getTime() + 30 * 60000); // settled after midnight
    // Both rounds share tokenMintedAt — reserveRoundNumbering cascades it (see
    // checkNumber.service.js), so a bill's rounds never disagree about their day.
    await Order.create([
      { restaurantId: rid, source: 'direct', sessionId, orderNumber: 'MW-1', orderType: 'dine_in', tableType: 'dine_in',
        status: 'served', total: 300, items: [{ name: 'Thali', quantity: 1, price: 300 }],
        tokenNumber, tokenMintedAt,
        createdAt: new Date(boundary.getTime() - 20 * 60000), payment: { status: 'paid', paidAt } },
      { restaurantId: rid, source: 'direct', sessionId, orderNumber: 'MW-1-2', orderType: 'dine_in', tableType: 'dine_in',
        status: 'served', total: 100, items: [{ name: 'Roti', quantity: 4, price: 25 }],
        tokenNumber, tokenMintedAt,
        createdAt: new Date(boundary.getTime() + 15 * 60000), payment: { status: 'paid', paidAt } },
    ]);
  }

  // Restaurant timezone is Asia/Kolkata (UTC+5:30), no businessDayStart override —
  // midnight IST on 2026-07-10 is 18:30 UTC on 2026-07-09. ordersSummary's
  // startDate/endDate are IST business days, not the UTC date of that instant.
  const BOUNDARY = new Date('2026-07-09T18:30:00.000Z');

  test('ordersSummary: a table RENUMBERED into the new day counts on the new day, with its new token', async () => {
    const { default: supertest } = await import('supertest');
    const rid = restaurant._id;
    // The rollover cron swept it just after midnight: fresh token #1, tokenMintedAt bumped.
    await seedStraddlingBill(rid, {
      boundary: BOUNDARY, tokenNumber: 1, tokenMintedAt: new Date(BOUNDARY.getTime() + 60000),
    });

    const before = await supertest(app).get(`/test/${rid}/summary?startDate=2026-07-09&endDate=2026-07-09`);
    assert.equal(before.status, 200, JSON.stringify(before.body));
    assert.equal(before.body.totalOrders, 0, 'renumbered away from the old day — no longer counts there');

    const after = await supertest(app).get(`/test/${rid}/summary?startDate=2026-07-10&endDate=2026-07-10`);
    assert.equal(after.status, 200, JSON.stringify(after.body));
    assert.equal(after.body.totalOrders, 1, 'one bill, on the day its token belongs to');
    assert.equal(after.body.totalRevenue, 400, 'both rounds worth of revenue');
  });

  test('ordersSummary: a table that KEPT yesterday\'s token stays on yesterday, even though it settled after midnight', async () => {
    const { default: supertest } = await import('supertest');
    const rid = restaurant._id;
    // Never renumbered — still carrying the previous day's #207 (the live Jalaram case).
    await seedStraddlingBill(rid, {
      boundary: BOUNDARY, tokenNumber: 207, tokenMintedAt: new Date(BOUNDARY.getTime() - 20 * 60000),
    });

    const after = await supertest(app).get(`/test/${rid}/summary?startDate=2026-07-10&endDate=2026-07-10`);
    assert.equal(after.status, 200, JSON.stringify(after.body));
    assert.equal(after.body.totalOrders, 0, 'its number says yesterday, so its revenue must not land on today');

    const before = await supertest(app).get(`/test/${rid}/summary?startDate=2026-07-09&endDate=2026-07-09`);
    assert.equal(before.status, 200, JSON.stringify(before.body));
    assert.equal(before.body.totalOrders, 1, 'counts on the day its token belongs to');
    assert.equal(before.body.totalRevenue, 400, 'both rounds worth of revenue');
  });

  test('ordersSummary: a legacy bill with no tokenMintedAt still dates by settlement (history does not move)', async () => {
    const { default: supertest } = await import('supertest');
    const rid = restaurant._id;
    await seedStraddlingBill(rid, { boundary: BOUNDARY, tokenNumber: 88, tokenMintedAt: null });

    const after = await supertest(app).get(`/test/${rid}/summary?startDate=2026-07-10&endDate=2026-07-10`);
    assert.equal(after.status, 200, JSON.stringify(after.body));
    assert.equal(after.body.totalOrders, 1, 'no token day recorded — falls back to payment.paidAt, exactly as before');
    assert.equal(after.body.totalRevenue, 400);
  });

  test('listOrders: discounted=true returns only orders with a discount', async () => {
    const { default: supertest } = await import('supertest');
    const rid = restaurant._id;
    const mk = (o) => Order.create({ restaurantId: rid, source: 'direct', orderType: 'counter', tableType: 'counter', status: 'served', items: [], ...o });
    await mk({ orderNumber: 'D1', total: 90, discountAmount: 10 });
    await mk({ orderNumber: 'D2', total: 100, discountAmount: 0 });
    await mk({ orderNumber: 'D3', total: 45, discountAmount: 55 });

    const all = await supertest(app).get(`/test/${rid}/orders`);
    assert.equal(all.body.total, 3, 'all orders without the filter');
    const disc = await supertest(app).get(`/test/${rid}/orders?discounted=true`);
    assert.equal(disc.body.total, 2, 'only D1 + D3 carried a discount');
    const nums = disc.body.orders.map((o) => o.orderNumber).sort();
    assert.deepEqual(nums, ['D1', 'D3']);
  });
});
