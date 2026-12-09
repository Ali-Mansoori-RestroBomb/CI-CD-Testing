import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod;
let StockLog;
let LegacyStockLog;
let backfillLegacyReferenceTypes;

const RID = new mongoose.Types.ObjectId();
const RID2 = new mongoose.Types.ObjectId();

before(async () => {
  mongod = await MongoMemoryServer.create({ binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined } });
  await mongoose.connect(mongod.getUri(), { dbName: 'backfillLegacyReftypeTest' });
  StockLog = (await import('../models/v2/StockLog.js')).default;
  LegacyStockLog = (await import('../models/StockLog.js')).default;
  const mod = await import('./backfill-legacy-reftype-v2.js');
  backfillLegacyReferenceTypes = mod.backfillLegacyReferenceTypes;
  await StockLog.init();
});

after(async () => { await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => { await Promise.all([StockLog.deleteMany({}), LegacyStockLog.deleteMany({})]); });

describe('backfillLegacyReferenceTypes', () => {
  it('(a) dry run reports scanned/matched/missingLegacy/byType; does not write', async () => {
    const iid = new mongoose.Types.ObjectId();
    const cancelLegacy = await LegacyStockLog.create({
      restaurantId: RID, ingredientId: iid, type: 'adjustment', quantity: 1, referenceType: 'order_cancel',
    });
    const saleLegacy = await LegacyStockLog.create({
      restaurantId: RID, ingredientId: iid, type: 'consumption', quantity: -2, referenceType: 'order',
    });
    const missingLegacyId = new mongoose.Types.ObjectId();

    await StockLog.collection.insertMany([
      { restaurantId: RID, ingredientId: iid, type: 'adjustment', quantity: 1, referenceType: 'migration', legacyId: cancelLegacy._id },
      { restaurantId: RID, ingredientId: iid, type: 'consumption', quantity: -2, referenceType: 'migration', legacyId: saleLegacy._id },
      // legacy row deleted / never resolved
      { restaurantId: RID, ingredientId: iid, type: 'consumption', quantity: -1, referenceType: 'migration', legacyId: missingLegacyId },
      // not a migrated row — must not be scanned
      { restaurantId: RID, ingredientId: iid, type: 'purchase', quantity: 5, referenceType: 'purchase_order' },
      // already backfilled — must not be re-scanned
      {
        restaurantId: RID, ingredientId: iid, type: 'consumption', quantity: -1, referenceType: 'migration',
        legacyId: new mongoose.Types.ObjectId(), legacyReferenceType: 'order',
      },
    ]);

    const result = await backfillLegacyReferenceTypes();

    assert.equal(result.scanned, 3, 'only migrated rows with no legacyReferenceType yet are scanned');
    assert.equal(result.matched, 2, 'the two rows whose legacy row was found and had a referenceType');
    assert.equal(result.missingLegacy, 1, 'the row whose legacy row no longer resolves');
    assert.deepEqual(result.byType, { order_cancel: 1, order: 1 });
    assert.equal(result.applied, 0, 'dry run does not apply');

    const row = await StockLog.findOne({ legacyId: cancelLegacy._id });
    assert.strictEqual(row.legacyReferenceType, undefined, 'no write happened in dry run');
  });

  it('(b) apply: true sets legacyReferenceType on rows whose legacy row resolves', async () => {
    const iid = new mongoose.Types.ObjectId();
    const cancelLegacy = await LegacyStockLog.create({
      restaurantId: RID, ingredientId: iid, type: 'adjustment', quantity: 1, referenceType: 'order_cancel',
    });
    await StockLog.collection.insertMany([
      { restaurantId: RID, ingredientId: iid, type: 'adjustment', quantity: 1, referenceType: 'migration', legacyId: cancelLegacy._id },
    ]);

    const result = await backfillLegacyReferenceTypes({ apply: true });
    assert.equal(result.applied, 1);

    const row = await StockLog.findOne({ legacyId: cancelLegacy._id });
    assert.equal(row.legacyReferenceType, 'order_cancel');
  });

  it('(c) a second apply run is a no-op (idempotent)', async () => {
    const iid = new mongoose.Types.ObjectId();
    const cancelLegacy = await LegacyStockLog.create({
      restaurantId: RID, ingredientId: iid, type: 'adjustment', quantity: 1, referenceType: 'order_cancel',
    });
    await StockLog.collection.insertMany([
      { restaurantId: RID, ingredientId: iid, type: 'adjustment', quantity: 1, referenceType: 'migration', legacyId: cancelLegacy._id },
    ]);

    const first = await backfillLegacyReferenceTypes({ apply: true });
    assert.equal(first.matched, 1);
    assert.equal(first.applied, 1);

    const second = await backfillLegacyReferenceTypes({ apply: true });
    assert.equal(second.scanned, 0, 'the row is already backfilled, so it is no longer scanned');
    assert.equal(second.matched, 0);
    assert.equal(second.applied, 0);
  });

  it('(d) restaurantId filters the scan', async () => {
    const iid = new mongoose.Types.ObjectId();
    const legacy1 = await LegacyStockLog.create({
      restaurantId: RID, ingredientId: iid, type: 'adjustment', quantity: 1, referenceType: 'order_cancel',
    });
    const legacy2 = await LegacyStockLog.create({
      restaurantId: RID2, ingredientId: iid, type: 'consumption', quantity: -1, referenceType: 'order',
    });
    await StockLog.collection.insertMany([
      { restaurantId: RID, ingredientId: iid, type: 'adjustment', quantity: 1, referenceType: 'migration', legacyId: legacy1._id },
      { restaurantId: RID2, ingredientId: iid, type: 'consumption', quantity: -1, referenceType: 'migration', legacyId: legacy2._id },
    ]);

    const result = await backfillLegacyReferenceTypes({ restaurantId: String(RID) });

    assert.equal(result.scanned, 1, 'only RID rows scanned');
    assert.equal(result.matched, 1);
    assert.deepEqual(result.byType, { order_cancel: 1 });
  });

  it('(e) a legacy row that exists but never had a referenceType is neither matched nor counted as missing', async () => {
    const iid = new mongoose.Types.ObjectId();
    const legacy = await LegacyStockLog.create({
      restaurantId: RID, ingredientId: iid, type: 'purchase', quantity: 5,
    });
    await StockLog.collection.insertMany([
      { restaurantId: RID, ingredientId: iid, type: 'purchase', quantity: 5, referenceType: 'migration', legacyId: legacy._id },
    ]);

    const result = await backfillLegacyReferenceTypes();

    assert.equal(result.scanned, 1);
    assert.equal(result.matched, 0);
    assert.equal(result.missingLegacy, 0);
    assert.deepEqual(result.byType, {});
  });
});
