import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, Staff, StaffEmployment, DailyAttendance, AttendanceMark, Restaurant, rid;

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
  AttendanceMark = (await import('../models/AttendanceMark.js')).default;
  Restaurant = (await import('../models/Restaurant.js')).default;
});
after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

beforeEach(async () => {
  await Promise.all([
    Staff.deleteMany({}), StaffEmployment.deleteMany({}), DailyAttendance.deleteMany({}),
    AttendanceMark.deleteMany({}), Restaurant.deleteMany({}),
  ]);
  const r = await Restaurant.create({
    name: 'Test Cafe',
    owner: { name: 'O', email: `o${Date.now()}@x.com`, phone: '9', passwordHash: 'x' },
    plan: { tier: 'growth', isActive: true },
    flags: { hrms: true },
    location: { type: 'Point', coordinates: [77.5946, 12.9716] },  // [lng, lat] — Bengaluru
    settings: { hrSelfMarking: { enabled: true, fenceMeters: 10 } },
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

let ctrl, businessDateIST;
before(async () => {
  ctrl = await import('./selfMark.controller.js');
  ({ businessDateIST } = await import('../services/drawerClose.service.js'));
});

const kioskReq = () => ({
  params: { restaurantId: rid },
  kiosk: { restaurantId: rid, deviceId: 'tab-1' },
  user: { restaurantId: rid, role: 'hr_kiosk', id: 'kiosk:tab-1' },
});

const markRow = (staffId, kind, accepted = true) => AttendanceMark.create({
  restaurantId: rid, staffId, date: new Date(`${businessDateIST(new Date())}T00:00:00.000Z`),
  kind, at: new Date(), verdict: accepted ? 'ok' : 'outside_fence', accepted, deviceId: 'tab-1',
});

describe('kioskRoster', () => {
  test('lists people who are set up in HR, with today\'s state', async () => {
    const asha = await addPerson('Asha');
    await markRow(asha._id, 'in');
    const res = mockRes();
    await ctrl.kioskRoster(kioskReq(), res, next);
    const row = res.body.people.find((p) => String(p.staffId) === String(asha._id));
    assert.equal(row.name, 'Asha');
    assert.equal(row.markedIn, true);
    assert.equal(row.markedOut, false);
  });

  test('omits people with no StaffEmployment — they cannot self-mark', async () => {
    await addPerson('Ravi', null);
    const res = mockRes();
    await ctrl.kioskRoster(kioskReq(), res, next);
    assert.equal(res.body.people.length, 0);
  });

  test('omits deactivated staff', async () => {
    const s = await addPerson('Gone');
    await Staff.updateOne({ _id: s._id }, { $set: { isActive: false } });
    const res = mockRes();
    await ctrl.kioskRoster(kioskReq(), res, next);
    assert.equal(res.body.people.length, 0);
  });

  test('a REFUSED mark does not count as marked in', async () => {
    const asha = await addPerson('Asha');
    await markRow(asha._id, 'in', false);
    const res = mockRes();
    await ctrl.kioskRoster(kioskReq(), res, next);
    assert.equal(res.body.people[0].markedIn, false);
  });

  test('carries no wage field of any kind', async () => {
    await addPerson('Asha');
    const res = mockRes();
    await ctrl.kioskRoster(kioskReq(), res, next);
    const s = JSON.stringify(res.body);
    for (const leak of ['wageAmount', 'wageBasis', 'salary']) {
      assert.ok(!s.includes(leak), `${leak} must never reach an unattended counter tablet`);
    }
  });

  test('is sorted by name so the grid is stable between renders', async () => {
    await addPerson('Zara');
    await addPerson('Asha');
    const res = mockRes();
    await ctrl.kioskRoster(kioskReq(), res, next);
    assert.deepEqual(res.body.people.map((p) => p.name), ['Asha', 'Zara']);
  });
});
