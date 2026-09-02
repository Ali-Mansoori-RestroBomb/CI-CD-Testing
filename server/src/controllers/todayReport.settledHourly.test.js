/**
 * getTodaySummary's hourly/byTimeSlot facets now bucket by WHEN a bill was
 * settled (payment.paidAt), not when it was punched (createdAt) — see
 * settledMatch in ../utils/orderRollup.js. Real end-to-end test (no mocked
 * Order.aggregate) so the actual $hour extraction on payment.paidAt is
 * exercised, not just the response-shaping logic todayReport.controller.test.js
 * already covers with a canned aggregate result.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, Restaurant, Order, getTodaySummary;

before(async () => {
  mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongoServer.getUri());
  Restaurant = (await import('../models/Restaurant.js')).default;
  Order = (await import('../models/Order.js')).default;
  ({ getTodaySummary } = await import('./todayReport.controller.js'));
});
after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

function mockRes() {
  return { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(p) { this.body = p; return this; } };
}

test('hourly buckets by payment.paidAt, not createdAt — and excludes an unsettled order entirely', async () => {
  const restaurant = await Restaurant.create({
    name: 'Hourly Diner', slug: 'hourly-' + Date.now(),
    owner: { name: 'O', email: `o${Math.random()}@x.c`, phone: '9999999999', passwordHash: 'h' },
    settings: { timezone: 'Asia/Kolkata' },
  });
  const rid = restaurant._id.toString();

  // Punched at 20:00 IST, but not settled until 13:00 IST — must land in the
  // 13:00 bucket, not the 20:00 one.
  const createdAt = new Date('2026-06-18T14:30:00.000Z'); // 20:00 IST
  const paidAt = new Date('2026-06-18T07:30:00.000Z');    // 13:00 IST (settled earlier the same business day — e.g. an online prepay)

  // tokenMintedAt set explicitly to the punch day: WHICH day a bill counts on is
  // its token's day (settledMatch, orderRollup.js), and left unset the pre-save
  // hook stamps the real clock — putting the fixture on whatever day the suite
  // happens to run. tokenNumber must be set too, or that same hook mints one and
  // overwrites tokenMintedAt along with it. Which HOUR within the day a bill lands
  // in is still paidAt, which is what this test is about.
  await Order.create([
    {
      restaurantId: restaurant._id, orderType: 'counter', status: 'served',
      orderNumber: 'ORD-H1', total: 500, items: [{ name: 'Thali', quantity: 1, price: 500 }],
      createdAt, tokenNumber: 1, tokenMintedAt: createdAt, payment: { status: 'paid', method: 'cash', paidAt },
    },
    {
      // A running, unsettled order at the same punched hour — must contribute nothing.
      restaurantId: restaurant._id, orderType: 'counter', status: 'served',
      orderNumber: 'ORD-H2', total: 300, items: [{ name: 'Dosa', quantity: 1, price: 300 }],
      createdAt, tokenNumber: 2, tokenMintedAt: createdAt,
    },
  ]);

  const req = {
    params: { restaurantId: rid },
    query: { date: '2026-06-18' },
    user: { role: 'owner', restaurantId: rid, id: 'u1' },
  };
  const res = mockRes();
  await getTodaySummary(req, res, (e) => { throw e; });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));

  const { hourly, byTimeSlot, totals } = res.body;
  assert.equal(hourly[13].revenue, 500, 'the settled order lands in its PAID hour (13:00 IST)');
  assert.equal(hourly[13].orders, 1);
  assert.equal(hourly[20].revenue, 0, 'nothing lands in the PUNCHED hour (20:00 IST) — that is not when it counts');
  assert.equal(byTimeSlot.lunch, 500, 'lunch slot (paid at 13:00), not dinner (punched at 20:00)');
  assert.equal(byTimeSlot.dinner, 0);
  assert.equal(totals.revenue, 500, 'the unsettled order contributes nothing to the headline total either');
  assert.equal(totals.orders, 1);
});
