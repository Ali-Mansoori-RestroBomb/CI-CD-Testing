import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, Staff, StaffEmployment, DailyAttendance, Restaurant, ctrl, rid;

const mockRes = () => ({
  statusCode: 200, body: null,
  status(c) { this.statusCode = c; return this; },
  json(b) { this.body = b; return this; },
});
const next = (err) => { if (err) throw err; };

before(async () => {
  mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongoServer.getUri());
  Staff = (await import('../models/Staff.js')).default;
  StaffEmployment = (await import('../models/StaffEmployment.js')).default;
  DailyAttendance = (await import('../models/DailyAttendance.js')).default;
  Restaurant = (await import('../models/Restaurant.js')).default;
  ctrl = await import('./attendance.controller.js');
});
after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

beforeEach(async () => {
  await Promise.all([
    Staff.deleteMany({}), StaffEmployment.deleteMany({}),
    DailyAttendance.deleteMany({}), Restaurant.deleteMany({}),
  ]);
  const r = await Restaurant.create({
    name: 'Test Cafe',
    owner: { name: 'O', email: `o${Date.now()}@x.com`, phone: '9', passwordHash: 'x' },
    plan: { tier: 'growth', isActive: true },
  });
  rid = r._id.toString();
});

const addPerson = async (name, empOver = {}) => {
  const s = await Staff.create({
    restaurantId: rid, name, phone: String(Math.floor(1e9 + Math.random() * 8e9)),
    passwordHash: 'x', role: 'kitchen',
  });
  if (empOver !== null) {
    await StaffEmployment.create({
      restaurantId: rid, staffId: s._id, wageBasis: 'monthly', wageAmount: 15000,
      dutyStart: '09:00', dutyEnd: '17:00', ...empOver,
    });
  }
  return s;
};

const req = (date) => ({ params: { restaurantId: rid, date }, user: { id: rid, role: 'owner', restaurantId: rid } });

describe('getDay', () => {
  test('creates the register prefilled on first read', async () => {
    await addPerson('Ramesh');
    const res = mockRes();
    await ctrl.getDay(req('2026-08-18'), res, next);
    assert.equal(res.body.status, 'draft');
    assert.equal(res.body.entries.length, 1);
    assert.equal(res.body.entries[0].status, 'present');
    assert.equal(res.body.entries[0].inTime, '09:00');
    assert.equal(await DailyAttendance.countDocuments({}), 1);
  });

  test('is idempotent — a second read does not create a second register', async () => {
    await addPerson('Ramesh');
    await ctrl.getDay(req('2026-08-18'), mockRes(), next);
    await ctrl.getDay(req('2026-08-18'), mockRes(), next);
    assert.equal(await DailyAttendance.countDocuments({}), 1);
  });

  test('lists people with no employment record in needsSetup, not as rows', async () => {
    await addPerson('Ramesh');
    await addPerson('Unset', null);
    const res = mockRes();
    await ctrl.getDay(req('2026-08-18'), res, next);
    assert.equal(res.body.entries.length, 1);
    assert.deepEqual(res.body.needsSetup.map((p) => p.name), ['Unset']);
  });

  test('a draft picks up someone added since it was created', async () => {
    await addPerson('Ramesh');
    await ctrl.getDay(req('2026-08-18'), mockRes(), next);
    await addPerson('Sunita');
    const res = mockRes();
    await ctrl.getDay(req('2026-08-18'), res, next);
    assert.equal(res.body.entries.length, 2);
  });

  test('keeps the row of someone deactivated after being marked', async () => {
    const person = await addPerson('Ramesh');
    await ctrl.getDay(req('2026-08-18'), mockRes(), next);
    await Staff.updateOne({ _id: person._id }, { $set: { isActive: false } });
    const res = mockRes();
    await ctrl.getDay(req('2026-08-18'), res, next);
    assert.equal(res.body.entries.length, 1, 'a marked day must not lose the row');
  });

  test('rejects a future date', async () => {
    const res = mockRes();
    await ctrl.getDay(req('2099-01-01'), res, next);
    assert.equal(res.statusCode, 400);
  });

  test('rejects a malformed date', async () => {
    const res = mockRes();
    await ctrl.getDay(req('18-08-2026'), res, next);
    assert.equal(res.statusCode, 400);
  });
});
