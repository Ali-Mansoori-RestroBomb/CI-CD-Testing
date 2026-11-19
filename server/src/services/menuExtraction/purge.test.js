import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('menu extraction purge', () => {
  let mongoServer, MenuExtraction, purge, deps;
  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    MenuExtraction = (await import('../../models/MenuExtraction.js')).default;
    purge = await import('./purge.js');
    ({ deps } = await import('./deps.js'));
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });
  beforeEach(async () => { await MenuExtraction.deleteMany({}); });

  test('deletes sources of jobs untouched for 30 days; keeps recent and in-flight ones', async () => {
    const deleted = [];
    deps.deleteObject = async (key) => { deleted.push(key); };
    const old = new Date(Date.now() - 31 * 86400000);
    const rid = new mongoose.Types.ObjectId();
    const files = [{ name: 'a', storageKey: 'k1', url: 'u1', status: 'done' }];
    const stale = await MenuExtraction.create({ restaurantId: rid, status: 'committed', files });
    const extracting = await MenuExtraction.create({ restaurantId: rid, status: 'extracting', files: [{ ...files[0], storageKey: 'k2' }] });
    const recent = await MenuExtraction.create({ restaurantId: rid, status: 'review', files: [{ ...files[0], storageKey: 'k3' }] });
    await MenuExtraction.collection.updateMany({ _id: { $in: [stale._id, extracting._id] } }, { $set: { updatedAt: old } });

    const r = await purge.purgeOldExtractionFiles();

    assert.deepEqual(deleted, ['k1']);
    assert.deepEqual(r, { jobs: 1, deleted: 1, failed: 0 });
    const after = await MenuExtraction.findById(stale._id).lean();
    assert.equal(after.files[0].storageKey, null);
    assert.equal(after.files[0].url, null);
    assert.ok(after.filesPurgedAt);
    assert.equal(after.updatedAt.getTime(), old.getTime());
    assert.equal((await MenuExtraction.findById(recent._id).lean()).files[0].storageKey, 'k3');
  });

  test('a failed delete keeps the key for the next run', async () => {
    deps.deleteObject = async () => { throw new Error('503'); };
    const job = await MenuExtraction.create({ restaurantId: new mongoose.Types.ObjectId(), status: 'review',
      files: [{ name: 'a', storageKey: 'k1', url: 'u1' }] });
    await MenuExtraction.collection.updateOne({ _id: job._id }, { $set: { updatedAt: new Date(Date.now() - 31 * 86400000) } });
    const r = await purge.purgeOldExtractionFiles();
    assert.equal(r.failed, 1);
    const after = await MenuExtraction.findById(job._id).lean();
    assert.equal(after.files[0].storageKey, 'k1');
    assert.equal(after.filesPurgedAt, undefined);
  });
});
