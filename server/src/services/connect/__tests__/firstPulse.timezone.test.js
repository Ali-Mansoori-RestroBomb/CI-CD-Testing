/**
 * TDD test for the firstPulse timezone fix.
 *
 * Before the fix: findBusiestDay / findBusiestHour used bare `$dayOfWeek` /
 * `$hour` which operate in UTC.  For a restaurant in Asia/Kolkata (UTC+5:30),
 * an order placed at 20:15 IST is stored as 14:45 UTC, so busiestHour showed
 * 14 instead of 20.
 *
 * After the fix: the aggregations receive the restaurant's IANA timezone and
 * use the `{ date, timezone }` object form so MongoDB bucketing is in local
 * wall-clock time.
 *
 * Test coverage:
 *   1. IST restaurant: 3 orders at ~20:xx IST + 1 at ~13:xx IST
 *      → busiestHour === 20, busiestDay === 'Tuesday'
 *   2. UTC control: same raw UTC instants, restaurant with timezone:'UTC'
 *      → busiestHour === 14, busiestDay === 'Tuesday' (14:45 UTC is still Tue)
 */
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import Order from '../../../models/Order.js';
import Restaurant from '../../../models/Restaurant.js';
import { buildFirstPulse } from '../firstPulse.service.js';

let mongo;
beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
});
afterAll(async () => {
  await mongoose.disconnect();
  await mongo.stop();
});
beforeEach(async () => {
  await Order.deleteMany({});
  await Restaurant.deleteMany({});
});

async function makeRestaurant(tz) {
  return Restaurant.create({
    name: 'TZ Test Diner',
    owner: {
      name: 'Owner',
      email: `owner-tz-${Date.now()}-${Math.random()}@test.com`,
      phone: '+910000000099',
      passwordHash: 'x',
    },
    settings: { timezone: tz },
  });
}

/**
 * Seed orders whose UTC instants map to the following IST times:
 *   PJ-1  2024-03-12 14:45 UTC  =  20:15 IST  (Tuesday evening, IST)
 *   PJ-2  2024-03-12 15:10 UTC  =  20:40 IST  (Tuesday evening, IST)
 *   PJ-3  2024-03-12 15:25 UTC  =  20:55 IST  (Tuesday evening, IST)
 *   PJ-4  2024-03-12 07:35 UTC  =  13:05 IST  (Tuesday afternoon, IST — only 1 order at this hour)
 *
 * 3 orders at hour 20 IST, 1 at hour 13 IST → busiestHour (IST) === 20
 * All four on 2024-03-12, which is a Tuesday in IST.
 */
async function seedOrders(restaurantId) {
  const importId = new mongoose.Types.ObjectId();
  await Order.create([
    {
      restaurantId,
      orderNumber: 'TZ-1',
      orderType: 'dine_in',
      total: 350,
      placedAt: new Date('2024-03-12T14:45:00Z'), // 20:15 IST
      items: [{ name: 'Paneer Tikka', quantity: 1, price: 350 }],
      externalOrderId: 'TZ-EXT-1',
      dataOrigin: { kind: 'petpooja', importId, importedAt: new Date() },
    },
    {
      restaurantId,
      orderNumber: 'TZ-2',
      orderType: 'dine_in',
      total: 520,
      placedAt: new Date('2024-03-12T15:10:00Z'), // 20:40 IST
      items: [{ name: 'Biryani', quantity: 1, price: 520 }],
      externalOrderId: 'TZ-EXT-2',
      dataOrigin: { kind: 'petpooja', importId, importedAt: new Date() },
    },
    {
      restaurantId,
      orderNumber: 'TZ-3',
      orderType: 'dine_in',
      total: 240,
      placedAt: new Date('2024-03-12T15:25:00Z'), // 20:55 IST
      items: [{ name: 'Paneer Tikka', quantity: 3, price: 80 }],
      externalOrderId: 'TZ-EXT-3',
      dataOrigin: { kind: 'petpooja', importId, importedAt: new Date() },
    },
    {
      restaurantId,
      orderNumber: 'TZ-4',
      orderType: 'dine_in',
      total: 180,
      placedAt: new Date('2024-03-12T07:35:00Z'), // 13:05 IST
      items: [{ name: 'Coffee', quantity: 1, price: 180 }],
      externalOrderId: 'TZ-EXT-4',
      dataOrigin: { kind: 'petpooja', importId, importedAt: new Date() },
    },
  ]);
}

test('IST restaurant: busiestHour = 20 and busiestDay = Tuesday (in Asia/Kolkata)', async () => {
  // FAILS before the timezone fix (returns busiestHour = 14 or 15 from UTC $hour)
  // PASSES after the fix (aggregation uses Asia/Kolkata → hour 20)
  const rest = await makeRestaurant('Asia/Kolkata');
  await seedOrders(rest._id);

  const out = await buildFirstPulse(rest._id);

  // 3 orders fall in the 20:xx IST hour, 1 in 13:xx IST → 20 wins
  expect(out.busiestHour).toBe(20);

  // 2024-03-12 in Asia/Kolkata is a Tuesday
  expect(out.busiestDay).toBe('Tuesday');

  // Sanity: totals unaffected
  expect(out.orderCount).toBe(4);
  expect(out.revenueTotal).toBe(1290);
});

test('UTC control: same instants, UTC restaurant → busiestHour = 14', async () => {
  // Proves the timezone parameter actually drives the bucketing.
  // The same UTC instants (14:45, 15:10, 15:25, 07:35) in a UTC restaurant
  // should produce busiestHour = 14 (three orders at 14:xx UTC).
  const rest = await makeRestaurant('UTC');
  await seedOrders(rest._id);

  const out = await buildFirstPulse(rest._id);

  // 14:45, 15:10, 15:25 UTC → hours 14, 15, 15  (two at 15, one at 14, one at 7)
  // Wait: 14:45→h14, 15:10→h15, 15:25→h15, 07:35→h7
  // h15 appears twice, h14 and h7 once each → busiestHour = 15 in UTC
  expect(out.busiestHour).toBe(15);

  // 2024-03-12 UTC is a Tuesday ($dayOfWeek=3) — all 4 orders on same UTC day
  expect(out.busiestDay).toBe('Tuesday');
});

test('IST restaurant: no Restaurant doc (null) → falls back to Asia/Kolkata default', async () => {
  // When the restaurant document does not exist, buildFirstPulse must default
  // to Asia/Kolkata (not UTC) so Indian merchants always get the right timezone.
  const rid = new mongoose.Types.ObjectId(); // no Restaurant.create()
  await seedOrders(rid);

  const out = await buildFirstPulse(rid);

  // Default is Asia/Kolkata → same result as the IST restaurant test
  expect(out.busiestHour).toBe(20);
  expect(out.busiestDay).toBe('Tuesday');
});
