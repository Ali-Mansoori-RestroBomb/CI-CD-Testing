import { test, describe, before, after, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, AttendanceMark, purgeExpiredSelfies, BATCH;
const rid = new mongoose.Types.ObjectId();
const sid = new mongoose.Types.ObjectId();
const NOW = new Date('2026-09-18T00:00:00.000Z');
const daysAgo = (n) => new Date(NOW.getTime() - n * 86_400_000);

before(async () => {
  mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongoServer.getUri());
  AttendanceMark = (await import('../models/AttendanceMark.js')).default;
  ({ purgeExpiredSelfies, BATCH } = await import('./selfiePurge.service.js'));
});
after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });
beforeEach(async () => { await AttendanceMark.deleteMany({}); });

const mark = (ageDays, over = {}) => AttendanceMark.create({
  restaurantId: rid, staffId: sid, date: daysAgo(ageDays), kind: 'in', at: daysAgo(ageDays),
  verdict: 'ok', accepted: true, selfieKey: `k-${ageDays}-${Math.random()}.jpg`,
  selfieUrl: 'https://cdn/x.jpg', distanceMeters: 4, accuracy: 8, ...over,
});

describe('purgeExpiredSelfies', () => {
  test('deletes the object and nulls the keys past the window', async () => {
    const m = await mark(91);
    const deleted = [];
    const r = await purgeExpiredSelfies({ now: NOW, retentionDays: 90, deleteObject: async (k) => { deleted.push(k); } });
    assert.equal(r.purged, 1);
    assert.deepEqual(deleted, [m.selfieKey]);

    const after = await AttendanceMark.findById(m._id).lean();
    assert.equal(after.selfieKey, null);
    assert.equal(after.selfieUrl, null);
  });

  test('KEEPS everything else on the row — payroll history must survive the face', async () => {
    const m = await mark(91);
    await purgeExpiredSelfies({ now: NOW, retentionDays: 90, deleteObject: async () => {} });
    const after = await AttendanceMark.findById(m._id).lean();
    assert.equal(after.verdict, 'ok');
    assert.equal(after.distanceMeters, 4);
    assert.equal(after.accuracy, 8);
    assert.ok(after.at);
  });

  test('leaves a mark inside the window alone', async () => {
    const m = await mark(89);
    const r = await purgeExpiredSelfies({ now: NOW, retentionDays: 90, deleteObject: async () => {} });
    assert.equal(r.purged, 0);
    const after = await AttendanceMark.findById(m._id).lean();
    assert.ok(after.selfieKey);
  });

  test('the boundary: exactly 90 days survives (cutoff is `$lt`, strict), one millisecond older is purged', async () => {
    // `at === cutoff` exactly — the query is `at: { $lt: cutoff }`, which is
    // strict, so equality sits INSIDE the retention window and must survive.
    const exact = await mark(90);
    // One millisecond before that instant is unambiguously past the cutoff.
    const overBoundary = await AttendanceMark.create({
      restaurantId: rid, staffId: sid, date: daysAgo(90), kind: 'in',
      at: new Date(daysAgo(90).getTime() - 1),
      verdict: 'ok', accepted: true, selfieKey: `k-boundary-${Math.random()}.jpg`,
      selfieUrl: 'https://cdn/x.jpg', distanceMeters: 4, accuracy: 8,
    });

    const r = await purgeExpiredSelfies({ now: NOW, retentionDays: 90, deleteObject: async () => {} });
    assert.equal(r.purged, 1);

    const exactAfter = await AttendanceMark.findById(exact._id).lean();
    assert.ok(exactAfter.selfieKey, 'exactly at the cutoff is still inside the window');

    const overAfter = await AttendanceMark.findById(overBoundary._id).lean();
    assert.equal(overAfter.selfieKey, null, 'one millisecond past the cutoff must be purged');
  });

  test('a row already purged is not scanned again', async () => {
    await mark(200, { selfieKey: null, selfieUrl: null });
    const r = await purgeExpiredSelfies({ now: NOW, retentionDays: 90, deleteObject: async () => {} });
    assert.equal(r.scanned, 0);
  });

  test('a storage failure leaves the keys in place so the next run retries', async () => {
    const m = await mark(91);
    const r = await purgeExpiredSelfies({
      now: NOW, retentionDays: 90,
      deleteObject: async () => { throw new Error('S3 down'); },
    });
    assert.equal(r.failed, 1);
    assert.equal(r.purged, 0);
    const after = await AttendanceMark.findById(m._id).lean();
    assert.ok(after.selfieKey, 'nulling the key while the object survives would orphan it for ever');
  });

  test('one failure does not stop the rest of the batch', async () => {
    const bad = await mark(91, { selfieKey: 'bad.jpg' });
    const good = await mark(92, { selfieKey: 'good.jpg' });
    const r = await purgeExpiredSelfies({
      now: NOW, retentionDays: 90,
      deleteObject: async (k) => { if (k === 'bad.jpg') throw new Error('nope'); },
    });
    assert.equal(r.purged, 1);
    assert.equal(r.failed, 1);

    // Assert final per-row state directly rather than only the aggregate
    // counts, so the test doesn't depend on which row the (unsorted) query
    // happens to process first.
    const badAfter = await AttendanceMark.findById(bad._id).lean();
    assert.equal(badAfter.selfieKey, 'bad.jpg', 'the failed delete must leave its key untouched');
    const goodAfter = await AttendanceMark.findById(good._id).lean();
    assert.equal(goodAfter.selfieKey, null, 'the successful delete must still be applied');
  });

  test('a failed write after a successful delete counts as failed, not purged, and the row is untouched', async () => {
    const m = await mark(91);
    const updateOneSpy = mock.method(AttendanceMark, 'updateOne', async () => {
      throw new Error('write failed');
    });
    try {
      const r = await purgeExpiredSelfies({ now: NOW, retentionDays: 90, deleteObject: async () => {} });
      assert.equal(r.failed, 1);
      assert.equal(r.purged, 0);
    } finally {
      updateOneSpy.mock.restore();
    }
    const after = await AttendanceMark.findById(m._id).lean();
    assert.ok(after.selfieKey, 'a write failure must not leave the key nulled with the object already deleted');
  });

  // THE RETENTION PROMISE, not a nicety. The run used to do exactly ONE batch
  // and stop, so anything past `BATCH` stale rows survived the night — and at
  // ~40 marks per store per day, daily arrivals overtake 500 at roughly 13
  // active stores, after which the backlog grows for ever while the log reads
  // `scanned=500 purged=500`. One row over the batch size is the boundary
  // that tells a looping purge from a single-shot one.
  test('purges a backlog LARGER than one batch — all of it, in one run', async () => {
    const rows = Array.from({ length: BATCH + 1 }, (_, i) => ({
      restaurantId: rid, staffId: sid, date: daysAgo(91), kind: 'in', at: daysAgo(91),
      verdict: 'ok', accepted: true, selfieKey: `bulk-${i}.jpg`, selfieUrl: 'https://cdn/x.jpg',
    }));
    await AttendanceMark.insertMany(rows);

    const r = await purgeExpiredSelfies({ now: NOW, retentionDays: 90, deleteObject: async () => {} });

    assert.equal(r.purged, BATCH + 1, 'every expired selfie must be gone when the run ends');
    assert.equal(r.ceilingHit, false);
    assert.equal(
      await AttendanceMark.countDocuments({ selfieKey: { $type: 'string' } }), 0,
      'a row still carrying a key is a selfie kept past ninety days',
    );
  });

  // The loop must be BOUNDED, or a pathological state spins all night. The
  // ceiling is reported rather than swallowed: silently stopping short is the
  // exact failure this whole fix is about.
  test('stops at the per-run ceiling and SAYS it left a backlog', async () => {
    await AttendanceMark.insertMany(Array.from({ length: 6 }, (_, i) => ({
      restaurantId: rid, staffId: sid, date: daysAgo(91), kind: 'in', at: daysAgo(91),
      verdict: 'ok', accepted: true, selfieKey: `ceil-${i}.jpg`, selfieUrl: 'https://cdn/x.jpg',
    })));

    const r = await purgeExpiredSelfies({
      now: NOW, retentionDays: 90, deleteObject: async () => {}, batch: 2, maxBatches: 2,
    });

    assert.equal(r.ceilingHit, true, 'hitting the ceiling must be visible, not silent');
    assert.equal(r.purged, 4, 'two batches of two, then stop');
    assert.equal(await AttendanceMark.countDocuments({ selfieKey: { $type: 'string' } }), 2);
  });

  // Failed rows keep their keys, so the NEXT query returns the same rows: a
  // loop with no progress check would re-scan them until the ceiling, turning
  // a storage outage into thousands of pointless deletes.
  test('a batch that purges nothing stops the run instead of re-scanning the same rows', async () => {
    await AttendanceMark.insertMany(Array.from({ length: 6 }, (_, i) => ({
      restaurantId: rid, staffId: sid, date: daysAgo(91), kind: 'in', at: daysAgo(91),
      verdict: 'ok', accepted: true, selfieKey: `down-${i}.jpg`, selfieUrl: 'https://cdn/x.jpg',
    })));

    const r = await purgeExpiredSelfies({
      now: NOW, retentionDays: 90, batch: 2, maxBatches: 50,
      deleteObject: async () => { throw new Error('S3 down'); },
    });

    assert.equal(r.batches, 1, 'one batch of no progress is enough to know the next is identical');
    assert.equal(r.failed, 2);
    assert.equal(r.purged, 0);
  });
});
