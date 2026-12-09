import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod;

before(async () => {
  mongod = await MongoMemoryServer.create({
    binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined },
  });
  await mongoose.connect(mongod.getUri(), { dbName: 'stockLogV2Test' });
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

describe('StockLogV2 schema', () => {
  it('(a) binds to the stocklogs_v2 collection', async () => {
    const { default: StockLog } = await import('./StockLog.js');
    assert.equal(StockLog.collection.collectionName, 'stocklogs_v2');
  });

  it('(b) keeps the five legacy type names unchanged', async () => {
    const { default: StockLog } = await import('./StockLog.js');
    const allowed = StockLog.schema.path('type').enumValues;
    assert.deepEqual(
      [...allowed].sort(),
      ['adjustment', 'consumption', 'production', 'purchase', 'waste'],
    );
  });

  it('(c) rejects a renamed type', async () => {
    const { default: StockLog } = await import('./StockLog.js');
    await assert.rejects(
      StockLog.create({
        restaurantId: new mongoose.Types.ObjectId(),
        ingredientId: new mongoose.Types.ObjectId(),
        type: 'receive',
        quantity: 1,
      }),
      /type/,
    );
  });

  it('(d) stores a negative quantity for consumption', async () => {
    const { default: StockLog } = await import('./StockLog.js');
    const row = await StockLog.create({
      restaurantId: new mongoose.Types.ObjectId(),
      ingredientId: new mongoose.Types.ObjectId(),
      type: 'consumption',
      quantity: -2.5,
      referenceType: 'order',
    });
    assert.equal(row.quantity, -2.5);
    assert.equal(row.referenceType, 'order');
  });
});
