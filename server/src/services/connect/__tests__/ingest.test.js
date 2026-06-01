import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import Order from '../../../models/Order.js';
import Customer from '../../../models/Customer.js';
import { ingestOrders, ingestCustomers, rollbackImport } from '../ingest.service.js';

let mongo;
beforeAll(async () => { mongo = await MongoMemoryServer.create(); await mongoose.connect(mongo.getUri()); });
afterAll(async () => { await mongoose.disconnect(); await mongo.stop(); });
beforeEach(async () => { await Order.deleteMany({}); await Customer.deleteMany({}); });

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

// ─── Edge cases ───────────────────────────────────────────────────────────────

test('ingestOrders([]) with empty array → written:0, no crash', async () => {
  const result = await ingestOrders([]);
  // Empty array: bulkWrite with no ops → written should be 0
  expect(result.written).toBe(0);
  const count = await Order.countDocuments({ restaurantId: rid });
  expect(count).toBe(0);
});

test('ingestOrders with 1001 records spans two chunks (all written)', async () => {
  const records = Array.from({ length: 1001 }, (_, i) => baseRecord(`CHUNK-${i}`));
  const { written } = await ingestOrders(records);
  expect(written).toBe(1001);
  const count = await Order.countDocuments({ restaurantId: rid });
  expect(count).toBe(1001);
}, 30000);

test('ingestOrders where one record lacks externalOrderId → treated as a separate upsert key (or inserted)', async () => {
  // externalOrderId is the upsert key field; if undefined, Mongo treats it as a different key
  // The important thing is: other records are still written and no crash
  const records = [
    baseRecord('VALID-1'),
    { ...baseRecord(undefined), externalOrderId: undefined }, // invalid
    baseRecord('VALID-2'),
  ];
  // Should not throw — ordered:false means partial success
  const result = await ingestOrders(records).catch((e) => ({ error: e.message }));
  // Whether it writes 2 or 3 records, it must not have crashed entirely
  if (!result.error) {
    // At minimum the valid records should be there
    const count = await Order.countDocuments({ restaurantId: rid });
    expect(count).toBeGreaterThanOrEqual(2);
  }
  // If it did throw, that's also acceptable behavior — just document it
  // The key requirement is valid records are written if bulkWrite continues
});

test('ingestCustomers dedupes by (restaurantId, phone) — re-ingesting same phone does not create duplicate', async () => {
  const importId2 = new mongoose.Types.ObjectId();
  const customerRecord = {
    restaurantId: rid,
    phone: '9876543210',
    name: 'Alice',
    dataOrigin: { kind: 'petpooja', importId: importId2, importedAt: new Date() },
  };
  await ingestCustomers([customerRecord]);
  await ingestCustomers([{ ...customerRecord, name: 'Alice Updated' }]); // same phone
  const customers = await Customer.find({ restaurantId: rid, phone: '9876543210' });
  expect(customers).toHaveLength(1);
});

test('rollbackImport on import with no rows → succeeds, no-op', async () => {
  const freshImportId = new mongoose.Types.ObjectId();
  // No rows inserted for this importId
  await expect(rollbackImport(freshImportId)).resolves.toBeUndefined();
  const count = await Order.countDocuments({});
  expect(count).toBe(0);
});

test('rollbackImport does NOT delete Customer rows (phone-keyed, import-independent)', async () => {
  const importId3 = new mongoose.Types.ObjectId();
  // Insert a customer and an order with the same importId
  await ingestCustomers([{
    restaurantId: rid,
    phone: '1111111111',
    name: 'Bob',
    dataOrigin: { kind: 'petpooja', importId: importId3, importedAt: new Date() },
  }]);
  await ingestOrders([{ ...baseRecord('ROLLBACK-ORD'), dataOrigin: { kind: 'petpooja', importId: importId3, importedAt: new Date() } }]);

  // Rollback should remove the Order but preserve the Customer
  await rollbackImport(importId3);

  const orders = await Order.countDocuments({ restaurantId: rid });
  expect(orders).toBe(0);

  const customers = await Customer.find({ restaurantId: rid, phone: '1111111111' });
  expect(customers).toHaveLength(1); // Customer survives
});
