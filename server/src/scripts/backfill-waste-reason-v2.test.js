import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod;
let StockLog;
let backfillWasteReasons;

const RID = new mongoose.Types.ObjectId();
const RID2 = new mongoose.Types.ObjectId();

before(async () => {
  mongod = await MongoMemoryServer.create({ binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined } });
  await mongoose.connect(mongod.getUri(), { dbName: 'backfillWasteReasonTest' });
  StockLog = (await import('../models/v2/StockLog.js')).default;
  const mod = await import('./backfill-waste-reason-v2.js');
  backfillWasteReasons = mod.backfillWasteReasons;
  await StockLog.init();
});

after(async () => { await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => { await StockLog.deleteMany({}); });

describe('backfillWasteReasons', () => {
  it('(a) dry run reports scanned, matched, unparsed for waste rows; does not write', async () => {
    const iid = new mongoose.Types.ObjectId();
    await StockLog.collection.insertMany([
      { restaurantId: RID, ingredientId: iid, type: 'waste', quantity: -1, note: 'spoilage — left out' },
      { restaurantId: RID, ingredientId: iid, type: 'waste', quantity: -1, note: 'expired' },
      { restaurantId: RID, ingredientId: iid, type: 'waste', quantity: -1, note: 'burnt' },
      { restaurantId: RID, ingredientId: iid, type: 'waste', quantity: -1, reason: 'other', note: 'some note' },
      { restaurantId: RID, ingredientId: iid, type: 'purchase', quantity: 10, note: 'purchase note' },
    ]);

    const result = await backfillWasteReasons();

    assert.equal(result.scanned, 3, 'only waste rows without reason are scanned (3 of 5 rows)');
    assert.equal(result.matched, 2, 'spoilage and expired match');
    assert.equal(result.unparsed, 1, 'burnt does not match any reason');
    assert.deepEqual(result.byReason, { spoilage: 1, expired: 1 }, 'counts by reason');
    assert.equal(result.applied, 0, 'dry run does not apply');

    const updated = await StockLog.findOne({ note: 'spoilage — left out' });
    assert.strictEqual(updated.reason, undefined, 'no reason was set in dry run');
  });

  it('(b) apply: true sets reason on parseable rows only', async () => {
    const iid = new mongoose.Types.ObjectId();
    await StockLog.collection.insertMany([
      { restaurantId: RID, ingredientId: iid, type: 'waste', quantity: -1, note: 'spoilage — left out' },
      { restaurantId: RID, ingredientId: iid, type: 'waste', quantity: -1, note: 'expired' },
      { restaurantId: RID, ingredientId: iid, type: 'waste', quantity: -1, note: 'burnt' },
    ]);

    const result = await backfillWasteReasons({ apply: true });

    assert.equal(result.scanned, 3);
    assert.equal(result.matched, 2);
    assert.equal(result.unparsed, 1);
    assert.equal(result.applied, 2, 'two rows were updated');

    const spoilage = await StockLog.findOne({ note: 'spoilage — left out' });
    assert.equal(spoilage.reason, 'spoilage');

    const expired = await StockLog.findOne({ note: 'expired' });
    assert.equal(expired.reason, 'expired');

    const burnt = await StockLog.findOne({ note: 'burnt' });
    assert.strictEqual(burnt.reason, undefined, 'unparsed row stays without reason');
  });

  it('(c) a second apply run re-scans unparseable rows but leaves them unmatched (idempotent)', async () => {
    const iid = new mongoose.Types.ObjectId();
    await StockLog.collection.insertMany([
      { restaurantId: RID, ingredientId: iid, type: 'waste', quantity: -1, note: 'spoilage — left out' },
      { restaurantId: RID, ingredientId: iid, type: 'waste', quantity: -1, note: 'expired' },
      { restaurantId: RID, ingredientId: iid, type: 'waste', quantity: -1, note: 'burnt' },
    ]);

    const first = await backfillWasteReasons({ apply: true });
    assert.equal(first.scanned, 3);
    assert.equal(first.matched, 2, 'spoilage and expired matched');
    assert.equal(first.applied, 2);

    const second = await backfillWasteReasons({ apply: true });
    assert.equal(second.scanned, 1, 'burnt row still lacks reason, gets re-scanned');
    assert.equal(second.matched, 0, 'burnt still does not match any reason');
    assert.equal(second.unparsed, 1);
    assert.equal(second.applied, 0, 'no update because burnt remains unparseable');
  });

  it('(d) restaurantId filters the scan', async () => {
    const iid = new mongoose.Types.ObjectId();
    await StockLog.collection.insertMany([
      { restaurantId: RID, ingredientId: iid, type: 'waste', quantity: -1, note: 'spoilage — left out' },
      { restaurantId: RID2, ingredientId: iid, type: 'waste', quantity: -1, note: 'expired' },
    ]);

    const result = await backfillWasteReasons({ restaurantId: String(RID) });

    assert.equal(result.scanned, 1, 'only RID rows scanned');
    assert.equal(result.matched, 1);
    assert.deepEqual(result.byReason, { spoilage: 1 });
  });
});
