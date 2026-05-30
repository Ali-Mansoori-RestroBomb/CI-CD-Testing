/**
 * Tests that ingestOrders persists the imported order's real `placedAt`
 * timestamp rather than silently dropping it (which Mongoose does when a
 * field is not declared on the schema).
 *
 * Bug: Order schema had no `placedAt` field, so Mongoose stripped it on
 * $setOnInsert, causing every imported order's timestamp to default to
 * createdAt (= import time). This made First Pulse render meaningless
 * busiest-day / hour / date-range numbers.
 */
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import Order from '../../../models/Order.js';
import { ingestOrders } from '../ingest.service.js';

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

const rid = new mongoose.Types.ObjectId();
const importId = new mongoose.Types.ObjectId();

test('ingestOrders persists placedAt — not silently dropped by schema', async () => {
  const historicalDate = new Date('2024-03-15T14:00:00Z');

  const record = {
    restaurantId: rid,
    orderType: 'dine_in',
    total: 150,
    placedAt: historicalDate,
    items: [{ name: 'Paneer Tikka', quantity: 2, price: 75 }],
    externalOrderId: 'PLACED-AT-TEST-1',
    dataOrigin: { kind: 'petpooja', importId, importedAt: new Date() },
  };

  await ingestOrders([record]);

  const order = await Order.findOne({ restaurantId: rid, externalOrderId: 'PLACED-AT-TEST-1' });
  expect(order).not.toBeNull();

  // The core assertion: placedAt must be the original historical date,
  // NOT the import time (createdAt). Before the schema fix this will fail
  // because Mongoose silently drops unknown fields on $setOnInsert.
  expect(order.placedAt).toBeDefined();
  expect(order.placedAt.toISOString()).toBe('2024-03-15T14:00:00.000Z');

  // Sanity: createdAt is the insert time (approximately now), not historical
  const ageMs = Date.now() - order.createdAt.getTime();
  expect(ageMs).toBeLessThan(10_000); // within 10 seconds of import
  expect(order.placedAt.getTime()).not.toBe(order.createdAt.getTime());
});
