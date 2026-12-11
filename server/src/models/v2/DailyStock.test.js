import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, DailyStock, Ingredient, CLIENT_VARIANCE_REASONS;

before(async () => {
  mongod = await MongoMemoryServer.create({
    binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined },
  });
  await mongoose.connect(mongod.getUri(), { dbName: 'dailyStockV2Test' });
  ({ default: DailyStock, CLIENT_VARIANCE_REASONS } = await import('./DailyStock.js'));
  Ingredient = (await import('./Ingredient.js')).default;
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

beforeEach(async () => {
  await DailyStock.deleteMany({});
  await Ingredient.deleteMany({});
});

const RID = new mongoose.Types.ObjectId();

describe('DailyStockV2', () => {
  it('(a) writes to the dailystocks_v2 collection', () => {
    assert.equal(DailyStock.collection.name, 'dailystocks_v2');
  });

  it('(b) defaults to draft with no submissions', async () => {
    const doc = await DailyStock.create({ restaurantId: RID, date: new Date('2026-08-11') });
    assert.equal(doc.status, 'draft');
    assert.deepEqual(doc.submissions.toObject(), []);
  });

  it('(c) one register per restaurant per date', async () => {
    const date = new Date('2026-08-11');
    await DailyStock.create({ restaurantId: RID, date });
    await assert.rejects(
      () => DailyStock.create({ restaurantId: RID, date }),
      (err) => err.code === 11000,
    );
  });

  it('(d) two restaurants may hold the same date', async () => {
    const date = new Date('2026-08-11');
    await DailyStock.create({ restaurantId: RID, date });
    await DailyStock.create({ restaurantId: new mongoose.Types.ObjectId(), date });
    assert.equal(await DailyStock.countDocuments({}), 2);
  });

  it('(e) an entry carries the count, the variance and its reason', async () => {
    const ingredientId = new mongoose.Types.ObjectId();
    const doc = await DailyStock.create({
      restaurantId: RID,
      date: new Date('2026-08-11'),
      entries: [{
        ingredientId, location: 'walk-in', unit: 'kg',
        opening: 12, purchases: 4, theoretical: 7.5,
        counted: 8, variance: 0.5, variancePercent: 6.67, band: 'red',
        varianceReason: 'wastage', varianceNote: 'dropped a tray',
      }],
    });
    const e = doc.entries[0];
    assert.equal(e.counted, 8);
    assert.equal(e.band, 'red');
    assert.equal(e.varianceReason, 'wastage');
  });

  it('(f) counted defaults to null, not zero — an uncounted row is not a zero count', async () => {
    const doc = await DailyStock.create({
      restaurantId: RID, date: new Date('2026-08-11'),
      entries: [{ ingredientId: new mongoose.Types.ObjectId(), unit: 'kg', opening: 1, purchases: 0, theoretical: 0 }],
    });
    assert.equal(doc.entries[0].counted, null);
    assert.equal(doc.entries[0].band, null);
  });

  it('(g) the variance reason enum is the register vocabulary, not the waste one', async () => {
    // The 7 reasons a PERSON may pick — CLIENT_VARIANCE_REASONS — are the
    // register's own vocabulary, distinct from the waste-log one. The schema
    // enum (VARIANCE_REASONS, via the actual path) is that same list plus
    // `not_explained`, which the system alone writes on an unexplained
    // amber/red row at auto-close (spec D3) and a client may never send —
    // see (h) below.
    const CLIENT_REASONS = ['measurement_error', 'other', 'received_unlogged', 'spillage', 'theft', 'unrecorded_usage', 'wastage'];
    assert.deepEqual(
      [...CLIENT_VARIANCE_REASONS].sort(),
      [...CLIENT_REASONS].sort(),
    );

    const path = DailyStock.schema.path('entries').schema.path('varianceReason');
    assert.deepEqual(
      path.enumValues.filter(Boolean).sort(),
      [...CLIENT_REASONS, 'not_explained'].sort(),
    );
  });

  it('(h) an unknown variance reason is rejected', async () => {
    await assert.rejects(() => DailyStock.create({
      restaurantId: RID, date: new Date('2026-08-11'),
      entries: [{ ingredientId: new mongoose.Types.ObjectId(), unit: 'kg', opening: 0, purchases: 0, theoretical: 0, varianceReason: 'cooking_error' }],
    }));
  });

  it('(i) a submission records its own id so reopen can reverse exactly it', async () => {
    const submitId = new mongoose.Types.ObjectId();
    const doc = await DailyStock.create({
      restaurantId: RID, date: new Date('2026-08-11'),
      submissions: [{ submitId, at: new Date(), by: new mongoose.Types.ObjectId() }],
    });
    assert.equal(String(doc.submissions[0].submitId), String(submitId));
    assert.equal(doc.submissions[0].reversedAt, null);
  });
});

describe('IngredientV2.lastCountedAt', () => {
  it('(j) defaults to null', async () => {
    const ing = await Ingredient.create({ restaurantId: RID, name: 'Paneer', unit: 'kg' });
    assert.equal(ing.lastCountedAt, null);
  });
});
