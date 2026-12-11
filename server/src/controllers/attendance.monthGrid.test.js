import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, DailyAttendance, Restaurant, ctrl, rid;

const mockRes = () => ({
  statusCode: 200, body: null,
  status(c) { this.statusCode = c; return this; },
  json(b) { this.body = b; return this; },
});
const next = (err) => { if (err) throw err; };

before(async () => {
  mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongoServer.getUri());
  DailyAttendance = (await import('../models/DailyAttendance.js')).default;
  Restaurant = (await import('../models/Restaurant.js')).default;
  ctrl = await import('./attendance.controller.js');
});
after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

beforeEach(async () => {
  await Promise.all([DailyAttendance.deleteMany({}), Restaurant.deleteMany({})]);
  const r = await Restaurant.create({
    name: 'Test Cafe',
    owner: { name: 'O', email: `o${Date.now()}@x.com`, phone: '9', passwordHash: 'x' },
    plan: { tier: 'growth', isActive: true },
  });
  rid = r._id.toString();
  for (const d of [16, 17, 18]) {
    await DailyAttendance.create({
      restaurantId: rid, date: new Date(Date.UTC(2026, 7, d)),
      entries: [{ staffId: new mongoose.Types.ObjectId(), status: 'present', inTime: '09:00' }],
    });
  }
});

const ctx = (q) => ({ params: { restaurantId: rid }, query: q, user: { id: rid, role: 'owner', restaurantId: rid } });

describe('monthGrid', () => {
  test('returns days in the range, oldest first', async () => {
    const res = mockRes();
    await ctrl.monthGrid(ctx({ from: '2026-08-16', to: '2026-08-18' }), res, next);
    assert.equal(res.body.days.length, 3);
    assert.deepEqual(res.body.days.map((d) => d.date), ['2026-08-16', '2026-08-17', '2026-08-18']);
  });

  test('excludes days outside the range', async () => {
    const res = mockRes();
    await ctrl.monthGrid(ctx({ from: '2026-08-17', to: '2026-08-17' }), res, next);
    assert.equal(res.body.days.length, 1);
  });

  test('rejects a range with no dates', async () => {
    const res = mockRes();
    await ctrl.monthGrid(ctx({}), res, next);
    assert.equal(res.statusCode, 400);
  });

  test('rejects a range longer than 92 days', async () => {
    const res = mockRes();
    await ctrl.monthGrid(ctx({ from: '2026-01-01', to: '2026-12-31' }), res, next);
    assert.equal(res.statusCode, 400);
  });
});
