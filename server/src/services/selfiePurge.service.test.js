import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, AttendanceMark, purgeExpiredSelfies;
const rid = new mongoose.Types.ObjectId();
const sid = new mongoose.Types.ObjectId();
const NOW = new Date('2026-09-18T00:00:00.000Z');
const daysAgo = (n) => new Date(NOW.getTime() - n * 86_400_000);

before(async () => {
  mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongoServer.getUri());
  AttendanceMark = (await import('../models/AttendanceMark.js')).default;
  ({ purgeExpiredSelfies } = await import('./selfiePurge.service.js'));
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
    await mark(91, { selfieKey: 'bad.jpg' });
    await mark(92, { selfieKey: 'good.jpg' });
    const r = await purgeExpiredSelfies({
      now: NOW, retentionDays: 90,
      deleteObject: async (k) => { if (k === 'bad.jpg') throw new Error('nope'); },
    });
    assert.equal(r.purged, 1);
    assert.equal(r.failed, 1);
  });
});
