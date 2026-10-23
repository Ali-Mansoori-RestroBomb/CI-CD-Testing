import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, AttendanceMark, MARK_VERDICTS;
const rid = new mongoose.Types.ObjectId();
const sid = new mongoose.Types.ObjectId();
const DATE = new Date(Date.UTC(2026, 8, 18));

before(async () => {
  mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongoServer.getUri());
  const mod = await import('./AttendanceMark.js');
  AttendanceMark = mod.default;
  MARK_VERDICTS = mod.MARK_VERDICTS;
});
after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });
beforeEach(async () => { await AttendanceMark.deleteMany({}); });

const base = (over = {}) => ({
  restaurantId: rid, staffId: sid, date: DATE, kind: 'in',
  at: new Date(), verdict: 'ok', accepted: true, deviceId: 'kiosk-1', ...over,
});

describe('AttendanceMark', () => {
  test('stores a full accepted mark', async () => {
    const m = await AttendanceMark.create(base({
      selfieKey: 'hr/selfies/x.jpg', selfieUrl: 'https://cdn/x.jpg',
      lat: 12.9716, lng: 77.5946, accuracy: 8, distanceMeters: 4,
    }));
    assert.equal(m.verdict, 'ok');
    assert.equal(m.accepted, true);
    assert.equal(m.distanceMeters, 4);
  });

  test('a refused mark is storable — accepted false is not an error', async () => {
    const m = await AttendanceMark.create(base({ verdict: 'outside_fence', accepted: false, distanceMeters: 4000, accuracy: 20 }));
    assert.equal(m.accepted, false);
  });

  test('a no-location mark stores null coordinates', async () => {
    const m = await AttendanceMark.create(base({ verdict: 'no_location', lat: null, lng: null, accuracy: null, distanceMeters: null }));
    assert.equal(m.lat, null);
    assert.equal(m.distanceMeters, null);
  });

  test('rejects an unknown verdict', async () => {
    await assert.rejects(() => AttendanceMark.create(base({ verdict: 'maybe' })));
  });

  test('rejects an unknown kind', async () => {
    await assert.rejects(() => AttendanceMark.create(base({ kind: 'lunch' })));
  });

  for (const field of ['restaurantId', 'staffId', 'date', 'kind']) {
    test(`requires ${field}`, async () => {
      const doc = base();
      delete doc[field];
      await assert.rejects(() => AttendanceMark.create(doc));
    });
  }

  test('MARK_VERDICTS is exactly the verdicts a mark can carry', () => {
    assert.deepEqual(MARK_VERDICTS, ['ok', 'outside_fence', 'no_location', 'mock_location', 'low_accuracy']);
  });

  test('the selfie index is a partial filter, not sparse — a null key must not be indexed', () => {
    const idx = AttendanceMark.schema.indexes().find(([keys]) => keys.selfieKey === 1 && keys.at === 1);
    assert.ok(idx, 'the selfieKey+at index should exist');
    assert.equal(idx[1].sparse, undefined);
    assert.deepEqual(idx[1].partialFilterExpression, { selfieKey: { $type: 'string' } });
  });
});
