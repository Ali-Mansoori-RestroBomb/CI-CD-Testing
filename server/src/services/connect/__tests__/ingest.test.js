import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import Order from '../../../models/Order.js';
import { ingestOrders, rollbackImport } from '../ingest.service.js';

let mongo;
beforeAll(async () => { mongo = await MongoMemoryServer.create(); await mongoose.connect(mongo.getUri()); });
afterAll(async () => { await mongoose.disconnect(); await mongo.stop(); });
beforeEach(async () => { await Order.deleteMany({}); });

const rid = new mongoose.Types.ObjectId();
const importId = new mongoose.Types.ObjectId();

const baseRecord = (extId) => ({
  restaurantId: rid,
  orderType: 'dine_in',
  total: 100,
  placedAt: new Date('2026-05-01'),
  items: [{ name: 'X', quantity: 1, price: 100 }],
  externalOrderId: extId,
  dataOrigin: { kind: 'petpooja', importId, importedAt: new Date() },
});

test('ingestOrders bulk-upserts with source tag', async () => {
  const records = [baseRecord('PJ-1'), baseRecord('PJ-2')];
  const { written } = await ingestOrders(records);
  expect(written).toBe(2);
  const found = await Order.find({ restaurantId: rid });
  expect(found).toHaveLength(2);
  expect(found[0].dataOrigin.kind).toBe('petpooja');
});

test('re-ingesting same externalOrderId is idempotent', async () => {
  await ingestOrders([baseRecord('PJ-1')]);
  await ingestOrders([baseRecord('PJ-1')]);  // duplicate
  const found = await Order.find({ restaurantId: rid });
  expect(found).toHaveLength(1);
});

test('rollbackImport deletes only that import\'s rows', async () => {
  const otherImport = new mongoose.Types.ObjectId();
  await ingestOrders([baseRecord('PJ-1')]);
  await ingestOrders([{ ...baseRecord('PJ-2'), dataOrigin: { kind: 'petpooja', importId: otherImport, importedAt: new Date() } }]);
  await rollbackImport(importId);
  const remaining = await Order.find({ restaurantId: rid });
  expect(remaining).toHaveLength(1);
  expect(remaining[0].externalOrderId).toBe('PJ-2');
});
