import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import Order from '../../../models/Order.js';
import Restaurant from '../../../models/Restaurant.js';
import { buildFirstPulse } from '../firstPulse.service.js';

let mongo;
beforeAll(async () => { mongo = await MongoMemoryServer.create(); await mongoose.connect(mongo.getUri()); });
afterAll(async () => { await mongoose.disconnect(); await mongo.stop(); });

// Helper: create a minimal Restaurant document with explicit timezone.
// The aggregation test data is expressed in UTC wall-clock hours — seed with
// timezone:'UTC' so the TZ-aware aggregation returns UTC hours (not IST offsets).
async function makeRestaurant(overrides = {}) {
  return Restaurant.create({
    name: 'Test Diner',
    owner: { name: 'Owner', email: `owner-${Date.now()}-${Math.random()}@test.com`, phone: '+910000000001', passwordHash: 'x' },
    settings: { timezone: 'UTC' },
    ...overrides,
  });
}

test('returns zero totals for empty restaurant', async () => {
  const rid = new mongoose.Types.ObjectId();
  const out = await buildFirstPulse(rid);
  expect(out.revenueTotal).toBe(0);
  expect(out.orderCount).toBe(0);
  expect(out.daysCovered).toBe(0);
  expect(out.topItem).toBeNull();
  expect(out.busiestDay).toBeNull();
  expect(out.busiestHour).toBeNull();
  // forecast may be null (brain down) or a value (brain running locally) — either is acceptable
  expect(out).toHaveProperty('forecast');
});

test('aggregates revenue + topItem + busiestDay + busiestHour', async () => {
  // Restaurant with UTC timezone — test timestamps expressed in UTC stay at the
  // same wall-clock hour after the timezone-aware aggregation fix.
  const rest = await makeRestaurant();
  const rid = rest._id;
  await Order.create([
    { restaurantId: rid, orderNumber: 'O1', orderType: 'dine_in', externalOrderId: 'EXT-1', total: 100, items: [{ name: 'Tea', quantity: 2, price: 50 }], createdAt: new Date('2026-05-04T08:00:00Z') }, // Mon 8am UTC
    { restaurantId: rid, orderNumber: 'O2', orderType: 'dine_in', externalOrderId: 'EXT-2', total: 200, items: [{ name: 'Tea', quantity: 1, price: 200 }], createdAt: new Date('2026-05-05T20:00:00Z') }, // Tue 8pm UTC
    { restaurantId: rid, orderNumber: 'O3', orderType: 'dine_in', externalOrderId: 'EXT-3', total: 300, items: [{ name: 'Coffee', quantity: 1, price: 300 }], createdAt: new Date('2026-05-05T20:30:00Z') }, // Tue 8pm UTC
  ]);
  const out = await buildFirstPulse(rid);
  expect(out.revenueTotal).toBe(600);
  expect(out.orderCount).toBe(3);
  expect(out.topItem.name).toBe('Tea');
  expect(out.topItem.count).toBe(3);
  expect(out.busiestDay).toBe('Tuesday');
  expect(out.busiestHour).toBe(20);
});
