import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { ensureChotuIndexes } from '../ensureChotuIndexes.js';

/**
 * Production connects with `autoIndex: false` (see config/db.js), so the three
 * unique indexes the B1 models rely on are built by nothing unless something
 * builds them explicitly. Each one IS a guarantee, not an optimisation:
 *
 *  - ChotuPrefs (restaurantId, staffId): without it `forUser`'s 11000 retry is
 *    unreachable, two prefs rows exist for one person, and a "stop" lands on the
 *    row the sender does not read.
 *  - ChotuNote (restaurantId, staffId, businessDay, dedupeKey): the dedupe.
 *  - ChotuDay (restaurantId, businessDay): one day doc per day, so the 1-5 reply
 *    and the score read the same document.
 *
 * Assertions read `collection.indexes()`. A test that builds the index in its own
 * setup and then checks that a duplicate throws passes whether or not anything in
 * the app builds it — that is how #188's gap reached main.
 */
const UNIQUE = {
  ChotuPrefs: { restaurantId: 1, staffId: 1 },
  ChotuNote: { restaurantId: 1, staffId: 1, businessDay: 1, dedupeKey: 1 },
  ChotuDay: { restaurantId: 1, businessDay: 1 },
  ChotuSlotRun: { restaurantId: 1, slot: 1, key: 1 },
};

const hasUnique = async (model, key) => (await model.collection.indexes())
  .some((i) => i.unique && JSON.stringify(i.key) === JSON.stringify(key));

const loadModels = async () => ({
  ChotuNote: (await import('../../../models/ChotuNote.js')).default,
  ChotuDay: (await import('../../../models/ChotuDay.js')).default,
  ChotuPrefs: (await import('../../../models/ChotuPrefs.js')).default,
  ChotuGoal: (await import('../../../models/ChotuGoal.js')).default,
  ChotuSlotRun: (await import('../../../models/ChotuSlotRun.js')).default,
});

describe('ensureChotuIndexes (autoIndex: false, as in production)', () => {
  let mongod, models;

  before(async () => {
    mongod = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongod.getUri(), { autoIndex: false });
    models = await loadModels();
    // Create the collections without their indexes.
    for (const name of Object.keys(UNIQUE)) await models[name].collection.insertOne({ touch: true });
  });
  after(async () => { await mongoose.disconnect(); await mongod.stop(); });

  it('the unique indexes are absent before it runs (precondition)', async () => {
    for (const [name, key] of Object.entries(UNIQUE)) {
      assert.equal(await hasUnique(models[name], key), false, `${name} already indexed`);
    }
  });

  it('builds all three unique indexes', async () => {
    await ensureChotuIndexes(models);
    for (const [name, key] of Object.entries(UNIQUE)) {
      assert.ok(await hasUnique(models[name], key), `${name} unique index missing`);
    }
  });

  it('a slot cannot be claimed twice for one store (11000)', async () => {
    await ensureChotuIndexes(models);
    const rid = new mongoose.Types.ObjectId();
    const doc = { restaurantId: rid, slot: 'morning', key: '2026-10-28', expiresAt: new Date(Date.now() + 1e9) };
    await models.ChotuSlotRun.collection.insertOne({ ...doc });
    await assert.rejects(models.ChotuSlotRun.collection.insertOne({ ...doc }), (e) => e.code === 11000);
  });

  it('is idempotent — safe to run on every boot', async () => {
    await ensureChotuIndexes(models);
    await ensureChotuIndexes(models);
  });
});

describe('connectDB builds the Chotu unique indexes with autoIndex off', () => {
  let mongod, prevUri, prevAutoIndex;

  before(async () => {
    mongod = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    prevUri = process.env.MONGODB_URI;
    prevAutoIndex = mongoose.get('autoIndex');
    process.env.MONGODB_URI = mongod.getUri();
    // Global switch, so connectDB's own connect inherits it — nothing here builds
    // an index; only db.js can.
    mongoose.set('autoIndex', false);
    const { default: connectDB } = await import('../../../config/db.js');
    await connectDB();
  });
  after(async () => {
    await mongoose.disconnect();
    await mongod.stop();
    mongoose.set('autoIndex', prevAutoIndex);
    if (prevUri === undefined) delete process.env.MONGODB_URI; else process.env.MONGODB_URI = prevUri;
  });

  it('every Chotu unique index exists after boot', async () => {
    const models = await loadModels();
    for (const [name, key] of Object.entries(UNIQUE)) {
      assert.ok(await hasUnique(models[name], key), `${name} unique index not built by db.js`);
    }
  });
});
