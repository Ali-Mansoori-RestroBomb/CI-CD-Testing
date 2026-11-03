import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';

/**
 * #265 Bug 6: a manager asks Chotu "aaj ka sale kitna hua?" and hears ₹0.
 *
 * The brain computed sales itself, counting only `served`/`delivered` orders
 * — a counter bill that is PAID stays `received`/`ready`, so a cafe's whole
 * day came back as zero — over a window the LLM wrote as naive ISO strings
 * (read as UTC, 5h30 off IST). This route hands the brain the dashboard's own
 * figure instead: the same window (restaurant timezone + business day) and the
 * same settled-bill rule (computeTodaySummary), so Chotu and the Today card
 * can never disagree.
 */
describe('GET /internal/restaurants/:rid/sales-summary', () => {
  let mongod, app, Restaurant, Order;
  let restaurant;
  const SECRET = 'brain-secret';

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    process.env.JWT_SECRET = 'x'.repeat(40);
    mongod = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongod.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    Order = (await import('../models/Order.js')).default;
    app = (await import('../app.js')).default;
    // After app.js: it loads server/.env, which may carry a real secret.
    process.env.BRAIN_INTERNAL_SECRET = SECRET;
  });
  after(async () => { await mongoose.disconnect(); await mongod.stop(); });

  beforeEach(async () => {
    await Promise.all([Restaurant.deleteMany({}), Order.deleteMany({})]);
    restaurant = await Restaurant.create({
      name: 'Sip Sales',
      slug: 'ss-' + Date.now() + Math.random().toString(36).slice(2, 8),
      segment: 'cafe',
      owner: { name: 'O', email: `o${Math.random().toString(36).slice(2)}@test.com`, phone: '0', passwordHash: 'h' },
      plan: { tier: 'growth', isActive: true },
      settings: { timezone: 'Asia/Kolkata' },
    });
  });

  /** An IST wall-clock time on 2026-11-03 as a UTC Date. */
  const ist = (hh, mm = 0, day = 3) => new Date(Date.UTC(2026, 10, day, hh, mm) - 330 * 60 * 1000);

  const bill = (over) => Order.create({
    restaurantId: restaurant._id,
    orderType: 'counter',
    tableType: 'counter',
    items: [{ name: 'Omelette', quantity: 1, price: 100 }],
    subtotal: 100,
    total: 100,
    ...over,
    // The pre-save hook stamps the token with "now"; in the field it is the punch
    // time, and it is what decides which day a settled bill counts on.
    tokenNumber: 1,
    tokenMintedAt: over.createdAt,
  });

  const get = (q = '', secret = SECRET) => request(app)
    .get(`/api/v1/internal/restaurants/${restaurant._id}/sales-summary${q}`)
    .set('X-Brain-Secret', secret);

  test('a paid counter bill that is still "received" counts — the ₹0 bug', async () => {
    await bill({ status: 'received', total: 250, createdAt: ist(10), payment: { status: 'paid', paidAt: ist(10, 5) } });
    await bill({ status: 'ready', total: 150, createdAt: ist(11), payment: { status: 'paid', paidAt: ist(11, 5) } });
    await bill({ status: 'served', orderType: 'dine_in', tableType: 'dine_in', total: 600, createdAt: ist(13), payment: { status: 'paid', paidAt: ist(14) } });

    const res = await get('?date=2026-11-03');
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.available, true);
    assert.equal(res.body.fromYmd, '2026-11-03');
    assert.equal(res.body.timezone, 'Asia/Kolkata');
    assert.equal(res.body.totals.revenue, 1000);
    assert.equal(res.body.totals.orders, 3);
  });

  test('the day is the restaurant\'s day (IST), not UTC', async () => {
    // 00:30 IST on the 3rd is still the 2nd in UTC — it is today's money.
    await bill({ status: 'served', total: 300, createdAt: ist(0, 20), payment: { status: 'paid', paidAt: ist(0, 30) } });
    // 23:30 IST on the 2nd — yesterday's.
    await bill({ status: 'served', total: 999, createdAt: ist(23, 20, 2), payment: { status: 'paid', paidAt: ist(23, 30, 2) } });

    const res = await get('?date=2026-11-03');
    assert.equal(res.body.totals.revenue, 300);
  });

  test('unpaid and cancelled bills are not sales; unpaid is reported separately as still open', async () => {
    await bill({ status: 'served', total: 400, createdAt: ist(12), payment: { status: 'paid', paidAt: ist(12, 10) } });
    await bill({ status: 'received', total: 220, createdAt: ist(12, 30) });
    await bill({ status: 'cancelled', total: 999, createdAt: ist(13), payment: { status: 'paid', paidAt: ist(13, 1) } });

    const res = await get('?date=2026-11-03');
    assert.equal(res.body.totals.revenue, 400);
    assert.equal(res.body.open.orders, 1);
    assert.equal(res.body.open.amount, 220);
  });

  test('a day with no sales is a real zero, not an error', async () => {
    const res = await get('?date=2026-11-03');
    assert.equal(res.status, 200);
    assert.equal(res.body.available, true);
    assert.equal(res.body.totals.revenue, 0);
  });

  test('no date → the restaurant\'s current business day', async () => {
    const res = await get('');
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.mode, 'day');
    assert.match(res.body.fromYmd, /^\d{4}-\d{2}-\d{2}$/);
  });

  test('a preset range works (yesterday)', async () => {
    const res = await get('?preset=yesterday');
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.preset, 'yesterday');
  });

  test('a bad date is a 400, never a silent zero', async () => {
    const res = await get('?date=03-11-2026');
    assert.equal(res.status, 400);
  });

  test('unknown restaurant → 404', async () => {
    const res = await request(app)
      .get(`/api/v1/internal/restaurants/${new mongoose.Types.ObjectId()}/sales-summary`)
      .set('X-Brain-Secret', SECRET);
    assert.equal(res.status, 404);
  });

  test('without the brain secret → 403', async () => {
    const res = await get('', 'wrong');
    assert.equal(res.status, 403);
  });
});
