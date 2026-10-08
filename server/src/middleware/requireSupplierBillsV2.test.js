import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Restaurant, requireSupplierBillsV2;
before(async () => {
  mongod = await MongoMemoryServer.create({ binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined } });
  await mongoose.connect(mongod.getUri(), { dbName: 'requireSupplierBills' });
  Restaurant = (await import('../models/Restaurant.js')).default;
  ({ requireSupplierBillsV2 } = await import('./requireSupplierBillsV2.js'));
});
after(async () => { await mongoose.disconnect(); await mongod.stop(); });

const run = async (rid) => {
  const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  let nexted = false;
  await requireSupplierBillsV2({ params: { restaurantId: String(rid) } }, res, () => { nexted = true; });
  return { res, nexted };
};

test('403 unless flags.supplierBillsV2 is true', async () => {
  const off = await Restaurant.collection.insertOne({ name: 'Off', flags: {} });
  const on = await Restaurant.collection.insertOne({ name: 'On', flags: { supplierBillsV2: true } });
  const a = await run(off.insertedId);
  assert.equal(a.nexted, false);
  assert.equal(a.res.statusCode, 403);
  assert.deepEqual(a.res.body, { error: 'Supplier bills are not switched on for this outlet' });
  assert.equal((await run(on.insertedId)).nexted, true);
});
