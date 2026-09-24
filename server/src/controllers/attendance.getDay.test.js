import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, Staff, StaffEmployment, DailyAttendance, Restaurant, ctrl, rid, businessDateIST;

const mockRes = () => ({
  statusCode: 200, body: null,
  status(c) { this.statusCode = c; return this; },
  json(b) { this.body = b; return this; },
});
const next = (err) => { if (err) throw err; };

// The register's auto-create window is bounded to "today or yesterday" —
// these tests exercise that path, so the date they use has to actually be
// today's business date, not a literal that drifts stale as real time passes.
let TODAY;

before(async () => {
  mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongoServer.getUri());
  Staff = (await import('../models/Staff.js')).default;
  StaffEmployment = (await import('../models/StaffEmployment.js')).default;
  DailyAttendance = (await import('../models/DailyAttendance.js')).default;
  Restaurant = (await import('../models/Restaurant.js')).default;
  ({ businessDateIST } = await import('../services/drawerClose.service.js'));
  ctrl = await import('./attendance.controller.js');
  TODAY = businessDateIST(new Date());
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
    await ctrl.getDay(req(TODAY), res, next);
    assert.equal(res.body.status, 'draft');
    assert.equal(res.body.entries.length, 1);
    assert.equal(res.body.entries[0].status, 'present');
    assert.equal(res.body.entries[0].inTime, '09:00');
    assert.equal(await DailyAttendance.countDocuments({}), 1);
  });

  test('is idempotent — a second read does not create a second register', async () => {
    await addPerson('Ramesh');
    await ctrl.getDay(req(TODAY), mockRes(), next);
    await ctrl.getDay(req(TODAY), mockRes(), next);
    assert.equal(await DailyAttendance.countDocuments({}), 1);
  });

  test('lists people with no employment record in needsSetup, not as rows', async () => {
    await addPerson('Ramesh');
    await addPerson('Unset', null);
    const res = mockRes();
    await ctrl.getDay(req(TODAY), res, next);
    assert.equal(res.body.entries.length, 1);
    assert.deepEqual(res.body.needsSetup.map((p) => p.name), ['Unset']);
  });

  test('a draft picks up someone added since it was created', async () => {
    await addPerson('Ramesh');
    await ctrl.getDay(req(TODAY), mockRes(), next);
    await addPerson('Sunita');
    const res = mockRes();
    await ctrl.getDay(req(TODAY), res, next);
    assert.equal(res.body.entries.length, 2);
  });

  test('keeps the row of someone deactivated after being marked', async () => {
    const person = await addPerson('Ramesh');
    await ctrl.getDay(req(TODAY), mockRes(), next);
    await Staff.updateOne({ _id: person._id }, { $set: { isActive: false } });
    const res = mockRes();
    await ctrl.getDay(req(TODAY), res, next);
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

// B1 (final review, blocking): a GET must never fabricate permanent
// attendance for a date outside the "today or yesterday" backfill window —
// it may compute the same prefill a create would, but it must not persist
// it. Only the first PATCH (see attendance.patchDay.test.js) opens the
// register for a date this old.
describe('getDay — old dates must not be persisted by a mere read', () => {
  const oldDate = () => {
    const d = new Date(TODAY);
    d.setUTCDate(d.getUTCDate() - 10);
    return d.toISOString().slice(0, 10);
  };

  test('a GET for an old date persists nothing but still returns a prefilled draft', async () => {
    await addPerson('Ramesh');
    const res = mockRes();
    await ctrl.getDay(req(oldDate()), res, next);

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.status, 'draft');
    assert.equal(res.body.entries.length, 1);
    assert.equal(res.body.entries[0].status, 'present');
    assert.equal(res.body.entries[0].inTime, '09:00');
    assert.equal(await DailyAttendance.countDocuments({}), 0, 'GET must not fabricate a permanent register');
  });

  test('repeated GETs for the same old date still persist nothing', async () => {
    await addPerson('Ramesh');
    await ctrl.getDay(req(oldDate()), mockRes(), next);
    await ctrl.getDay(req(oldDate()), mockRes(), next);
    assert.equal(await DailyAttendance.countDocuments({}), 0);
  });
});
