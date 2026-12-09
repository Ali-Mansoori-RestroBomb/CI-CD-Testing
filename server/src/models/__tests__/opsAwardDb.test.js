import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('OpsAward constraints', () => {
  let mongod, OpsAward, rid, staffId;

  before(async () => {
    mongod = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongod.getUri());
    OpsAward = (await import('../OpsAward.js')).default;
    await OpsAward.syncIndexes();
    rid = new mongoose.Types.ObjectId();
    staffId = new mongoose.Types.ObjectId();
  });

  after(async () => {
    await mongoose.disconnect();
    await mongod.stop();
  });

  const base = () => ({
    restaurantId: rid, staffId, staffName: 'Ramesh',
    periodFrom: '2026-07-01', periodTo: '2026-07-31',
    awardedBy: { kind: 'staff', name: 'Asha' },
  });

  test('the database REFUSES a second award for the same person and period', async () => {
    // Asserting the CONSTRAINT, not a race: three concurrent upserts serialise
    // on a single-node in-memory Mongo whether the index exists or not, which
    // is how a guard gets believed without ever having worked. Stage 1 hit
    // exactly this.
    await OpsAward.create(base());
    await assert.rejects(
      () => OpsAward.create({ ...base(), reason: 'a second click' }),
      (err) => err.code === 11000,
    );
    assert.equal(await OpsAward.countDocuments({ restaurantId: rid }), 1);
  });

  test('a different period for the same person is allowed', async () => {
    // The contrast case. Without it, an index over {restaurantId, staffId}
    // alone would satisfy the test above and silently cap each person at one
    // award for life.
    await OpsAward.create({ ...base(), periodFrom: '2026-08-01', periodTo: '2026-08-31' });
    assert.equal(await OpsAward.countDocuments({ restaurantId: rid, staffId }), 2);
  });

  test('a different person in the same period is allowed', async () => {
    await OpsAward.create({ ...base(), staffId: new mongoose.Types.ObjectId(), staffName: 'Priya' });
    // 3 awards, 2 people, 2 periods — three different numbers.
    assert.equal(await OpsAward.countDocuments({ restaurantId: rid }), 3);
  });

  test('another outlet is unaffected by this one', async () => {
    const other = new mongoose.Types.ObjectId();
    await OpsAward.create({ ...base(), restaurantId: other });
    assert.equal(await OpsAward.countDocuments({ restaurantId: other }), 1);
    assert.equal(await OpsAward.countDocuments({ restaurantId: rid }), 3);
  });
});
