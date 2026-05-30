/**
 * Tests that firstPulse aggregates by `placedAt` (the true business timestamp)
 * rather than `createdAt` (= import time) for imported orders.
 *
 * Bug: findBusiestDay and findBusiestHour grouped by $createdAt, so imported
 * orders all appeared to happen at import time (now), producing wrong
 * busiest-day / hour / daysCovered results on the First Pulse "aha" screen.
 *
 * Fix: use $ifNull: ['$placedAt', '$createdAt'] so imported orders use the
 * real historical timestamp while native orders (no placedAt) fall back to
 * createdAt. No dataOrigin filter — blending native + imported is correct
 * (re-import is deduplicated by the ingest upsert key).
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
});

// Helper: minimal Restaurant with an explicit timezone.
// These tests express their timestamps in UTC wall-clock hours, so we use
// timezone:'UTC' to prevent the IST default from shifting buckets.
async function makeRestaurant(tz = 'UTC') {
  return Restaurant.create({
    name: 'PlacedAt Test Diner',
    owner: {
      name: 'Owner',
      email: `owner-placedat-${Date.now()}-${Math.random()}@test.com`,
      phone: '+910000000002',
      passwordHash: 'x',
    },
    settings: { timezone: tz },
  });
}

test('firstPulse uses placedAt for busiestDay/busiestHour/daysCovered — not createdAt', async () => {
  const rest = await makeRestaurant('UTC');
  const rid = rest._id;
  const importId = new mongoose.Types.ObjectId();

  // Two orders on Tuesday 2024-03-12 at 20:00 UTC — these are the historical timestamps.
  // One order on Monday  2024-03-11 at 08:00 UTC.
  // All three are "created" (imported) just now — if the bug is present,
  // busiestDay would return today's weekday and daysCovered would be ~1.

  const tuesdayEvening1 = new Date('2024-03-12T20:00:00Z'); // $dayOfWeek = 3 (Tuesday) in UTC
  const tuesdayEvening2 = new Date('2024-03-12T20:30:00Z'); // $dayOfWeek = 3 (Tuesday) in UTC
  const mondayMorning   = new Date('2024-03-11T08:00:00Z'); // $dayOfWeek = 2 (Monday) in UTC

  await Order.create([
    {
      restaurantId: rid,
      orderNumber: 'PA-1',
      orderType: 'dine_in',
      total: 100,
      placedAt: tuesdayEvening1,
      items: [{ name: 'Dosa', quantity: 1, price: 100 }],
      externalOrderId: 'PA-PLACED-1',
      dataOrigin: { kind: 'petpooja', importId, importedAt: new Date() },
    },
    {
      restaurantId: rid,
      orderNumber: 'PA-2',
      orderType: 'dine_in',
      total: 200,
      placedAt: tuesdayEvening2,
      items: [{ name: 'Dosa', quantity: 1, price: 200 }],
      externalOrderId: 'PA-PLACED-2',
      dataOrigin: { kind: 'petpooja', importId, importedAt: new Date() },
    },
    {
      restaurantId: rid,
      orderNumber: 'PA-3',
      orderType: 'dine_in',
      total: 150,
      placedAt: mondayMorning,
      items: [{ name: 'Idli', quantity: 2, price: 75 }],
      externalOrderId: 'PA-PLACED-3',
      dataOrigin: { kind: 'petpooja', importId, importedAt: new Date() },
    },
  ]);

  const out = await buildFirstPulse(rid);

  // Tuesday had 2 orders vs Monday's 1 — must win regardless of what weekday "today" is
  expect(out.busiestDay).toBe('Tuesday');

  // Both Tuesday orders were at hour 20 UTC — must win regardless of current hour
  expect(out.busiestHour).toBe(20);

  // Date range spans Mon 2024-03-11 → Tue 2024-03-12 = 2 days (ceil of ~1.02 days = 2)
  // If using createdAt instead, all three orders would have createdAt≈now → daysCovered=1
  expect(out.daysCovered).toBeGreaterThanOrEqual(2);

  // Revenue + count still correct
  expect(out.revenueTotal).toBe(450);
  expect(out.orderCount).toBe(3);
});

test('firstPulse falls back to createdAt when placedAt is absent (native orders)', async () => {
  const rest = await makeRestaurant('UTC');
  const rid = rest._id;

  // Native orders: no placedAt. Mongoose timestamps: true sets createdAt.
  // We forcibly set createdAt via $timestamp override using insertMany with createdAt field.
  await Order.create([
    {
      restaurantId: rid,
      orderNumber: 'NAT-1',
      orderType: 'dine_in',
      total: 50,
      items: [{ name: 'Chai', quantity: 1, price: 50 }],
      externalOrderId: 'NAT-ORD-1',
      createdAt: new Date('2025-07-04T20:00:00Z'), // Friday 20:00 UTC
    },
    {
      restaurantId: rid,
      orderNumber: 'NAT-2',
      orderType: 'dine_in',
      total: 50,
      items: [{ name: 'Chai', quantity: 1, price: 50 }],
      externalOrderId: 'NAT-ORD-2',
      createdAt: new Date('2025-07-04T20:30:00Z'), // Friday 20:30 UTC
    },
  ]);

  const out = await buildFirstPulse(rid);

  // Without placedAt, should fall back to createdAt → Friday, hour 20 (UTC timezone)
  expect(out.busiestDay).toBe('Friday');
  expect(out.busiestHour).toBe(20);
  expect(out.revenueTotal).toBe(100);
});
