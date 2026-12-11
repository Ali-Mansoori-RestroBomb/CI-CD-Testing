import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { ensureVoiceIndexes } from '../ensureVoiceIndexes.js';

/**
 * Production connects with `autoIndex: false` (see config/db.js). Both of these
 * unique indexes ARE the correctness guarantee, not an optimisation:
 *
 *  - VoiceTurn's: without it `turnLog.begin` never gets a duplicate-key error, so
 *    every retried turn is applied again. A doubled "punch kar do" is two orders —
 *    gate 4, the one gate with no fallback.
 *  - VoiceDraft's: without it a device can hold two active drafts and the
 *    captain's order splits between them.
 *
 * So this asserts they are built even when Mongoose would not build them.
 */
describe('ensureVoiceIndexes (autoIndex: false, as in production)', () => {
  let mongod, VoiceTurn, VoiceDraft;

  before(async () => {
    mongod = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongod.getUri(), { autoIndex: false });
    VoiceTurn = (await import('../../../../models/VoiceTurn.js')).default;
    VoiceDraft = (await import('../../../../models/VoiceDraft.js')).default;
    // Touch both collections so they exist without their indexes.
    await VoiceTurn.create({ restaurantId: new mongoose.Types.ObjectId(), deviceId: 'd', turnId: 't' });
    await VoiceDraft.collection.insertOne({ restaurantId: new mongoose.Types.ObjectId(), deviceId: 'd', active: true });
  });
  after(async () => { await mongoose.disconnect(); await mongod.stop(); });

  const names = async (model) => (await model.collection.indexes()).map((i) => i.name);

  it('builds the unique turn-id index that autoIndex:false skipped', async () => {
    assert.ok(!(await names(VoiceTurn)).some((n) => n.includes('turnId')), 'precondition: index absent');
    await ensureVoiceIndexes({ VoiceTurn, VoiceDraft });
    assert.ok((await names(VoiceTurn)).some((n) => n.includes('turnId')));
  });

  it('builds the one-active-draft-per-device index', async () => {
    await ensureVoiceIndexes({ VoiceTurn, VoiceDraft });
    assert.ok((await names(VoiceDraft)).includes('one_active_draft_per_device'));
  });

  it('is idempotent — safe to run on every boot', async () => {
    await ensureVoiceIndexes({ VoiceTurn, VoiceDraft });
    await ensureVoiceIndexes({ VoiceTurn, VoiceDraft });
  });

  it('a duplicate turn id is now a duplicate-key error, which is what replay depends on', async () => {
    await ensureVoiceIndexes({ VoiceTurn, VoiceDraft });
    const rid = new mongoose.Types.ObjectId();
    await VoiceTurn.create({ restaurantId: rid, deviceId: 'dev', turnId: 'same' });
    await assert.rejects(
      () => VoiceTurn.create({ restaurantId: rid, deviceId: 'dev', turnId: 'same' }),
      (err) => err.code === 11000,
    );
  });
});
