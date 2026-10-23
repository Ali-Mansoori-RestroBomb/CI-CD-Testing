// server/src/services/selfMarkRegister.service.test.js
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

// Trimmed from the plan's shared fixture: mockRes/next and AttendanceMark are
// dropped here on purpose. This is a pure service test — no controller is
// ever called, and applyMarkToRegister does not touch AttendanceMark at all
// (see the module doc for why). Importing and clearing it here would
// misstate what this file actually exercises.
let mongoServer, Staff, StaffEmployment, DailyAttendance, Restaurant, rid;

before(async () => {
  mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongoServer.getUri());
  Staff = (await import('../models/Staff.js')).default;
  StaffEmployment = (await import('../models/StaffEmployment.js')).default;
  DailyAttendance = (await import('../models/DailyAttendance.js')).default;
  Restaurant = (await import('../models/Restaurant.js')).default;
});
after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

beforeEach(async () => {
  await Promise.all([
    Staff.deleteMany({}), StaffEmployment.deleteMany({}), DailyAttendance.deleteMany({}),
    Restaurant.deleteMany({}),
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

let applyMarkToRegister, businessDateIST, TODAY, DATE;

before(async () => {
  ({ applyMarkToRegister } = await import('./selfMarkRegister.service.js'));
  ({ businessDateIST } = await import('./drawerClose.service.js'));
  TODAY = businessDateIST(new Date());
  DATE = new Date(`${TODAY}T00:00:00.000Z`);
});

// isFirstIn defaults true — most cases are a first arrival. The repeat-arrival
// test passes it explicitly, which is the point: the flag is the caller's call.
const apply = (staffId, kind, hhmmUtc, over = {}) => applyMarkToRegister({
  restaurantId: rid, staffId, date: DATE, kind,
  at: new Date(`${TODAY}T${hhmmUtc}:00.000Z`), staffName: 'Asha', isFirstIn: true, ...over,
});

const entryFor = async (staffId) => {
  const doc = await DailyAttendance.findOne({ restaurantId: rid, date: DATE }).lean();
  return doc?.entries.find((e) => String(e.staffId) === String(staffId));
};

describe('applyMarkToRegister', () => {
  test('the first in-mark opens the register and sets present + inTime', async () => {
    const s = await addPerson('Asha');
    const r = await apply(s._id, 'in', '03:35');       // 09:05 IST
    assert.equal(r.applied, true);
    const e = await entryFor(s._id);
    assert.equal(e.status, 'present');
    assert.equal(e.inTime, '09:05');
  });

  test('a second in-mark does NOT move the register — the first arrival is the arrival', async () => {
    const s = await addPerson('Asha');
    await apply(s._id, 'in', '03:35');                                    // 09:05 IST
    const r = await apply(s._id, 'in', '05:00', { isFirstIn: false });    // 10:30 IST
    assert.equal(r.applied, false);
    assert.equal(r.reason, 'already_marked_in');
    const e = await entryFor(s._id);
    assert.equal(e.inTime, '09:05', 'a later in-mark must not overwrite the arrival');
  });

  test('an out-mark sets outTime', async () => {
    const s = await addPerson('Asha');
    await apply(s._id, 'in', '03:35');
    await apply(s._id, 'out', '12:00');                 // 17:30 IST
    const e = await entryFor(s._id);
    assert.equal(e.outTime, '17:30');
  });

  test('a later out-mark overwrites — the last departure is the departure', async () => {
    const s = await addPerson('Asha');
    await apply(s._id, 'in', '03:35');
    await apply(s._id, 'out', '12:00');                 // 17:30 IST
    await apply(s._id, 'out', '13:30');                 // 19:00 IST
    const e = await entryFor(s._id);
    assert.equal(e.outTime, '19:00');
  });

  test('a locked day is not written, and is not reopened', async () => {
    const s = await addPerson('Asha');
    await apply(s._id, 'in', '03:35');
    await DailyAttendance.updateOne({ restaurantId: rid, date: DATE }, { $set: { status: 'locked', lockedAt: new Date() } });

    const r = await apply(s._id, 'out', '12:00');
    assert.equal(r.applied, false);
    assert.equal(r.reason, 'locked');
    const doc = await DailyAttendance.findOne({ restaurantId: rid, date: DATE }).lean();
    assert.equal(doc.status, 'locked', 'a self-mark must never reopen a locked day');
    assert.equal(doc.entries.find((e) => String(e.staffId) === String(s._id)).outTime, null);
  });

  test('the register is opened prefilled — everyone else is there too', async () => {
    const asha = await addPerson('Asha');
    await addPerson('Ravi');
    await apply(asha._id, 'in', '03:35');
    const doc = await DailyAttendance.findOne({ restaurantId: rid, date: DATE }).lean();
    assert.equal(doc.entries.length, 2, 'opening via a self-mark must use the same prefill the manager sees');
  });

  test('an audit row names the kiosk as the source', async () => {
    const s = await addPerson('Asha');
    await apply(s._id, 'in', '03:35');
    const doc = await DailyAttendance.findOne({ restaurantId: rid, date: DATE }).lean();
    const row = doc.editHistory.at(-1);
    assert.equal(row.action, 'self_mark');
    assert.match(row.byName, /Asha/);
    assert.match(row.byName, /kiosk/i);
  });

  test('an app mark is named "(app)", not "(kiosk)"', async () => {
    const s = await addPerson('Asha');
    await apply(s._id, 'in', '03:35', { source: 'app' });
    const row = (await DailyAttendance.findOne({ restaurantId: rid, date: DATE }).lean()).editHistory.at(-1);
    assert.equal(row.byName, 'Asha (app)');
  });

  test('someone with no entry row on the day is added rather than dropped', async () => {
    const asha = await addPerson('Asha');
    await apply(asha._id, 'in', '03:35');
    // Someone set up AFTER the register opened.
    const late = await addPerson('Late Joiner');
    const r = await apply(late._id, 'in', '04:00');
    assert.equal(r.applied, true);
    assert.ok(await entryFor(late._id));
  });

  test('a week-off prefill is flipped to present by an in-mark', async () => {
    // Distinct from the plain "first in-mark" test above: addPerson never sets
    // weeklyOff, so that test's person prefills to status: 'present' already —
    // entry.status = 'present' in the service has nothing to prove there.
    // Here the prefill starts at 'week_off' with inTime: null, so only the
    // production line actually flipping status can turn this green.
    const dow = new Date(DATE).getUTCDay();
    const s = await addPerson('Asha', { weeklyOff: [dow] });
    const before = await entryFor(s._id);
    assert.equal(before, undefined, 'register not open yet');
    const r = await apply(s._id, 'in', '03:35');       // 09:05 IST
    assert.equal(r.applied, true);
    const e = await entryFor(s._id);
    assert.equal(e.status, 'present');
    assert.equal(e.inTime, '09:05');
  });

  test('a leave classification already on the entry is cleared by an in-mark', async () => {
    // Seeded directly rather than via apply(), because nothing apply() can do
    // produces a 'leave' row — this pins the clearing lines against a state
    // an earlier manager edit (or a leave-marking flow) could actually leave
    // behind before someone self-marks in.
    const s = await addPerson('Asha');
    await DailyAttendance.create({
      restaurantId: rid, date: DATE,
      entries: [{
        staffId: s._id, status: 'leave', leaveType: 'casual', leavePaid: true,
        inTime: null, outTime: null, shiftCount: null, lateMinutes: null, incomplete: false, note: '',
      }],
    });
    const r = await apply(s._id, 'in', '03:35');
    assert.equal(r.applied, true);
    const e = await entryFor(s._id);
    assert.equal(e.status, 'present');
    assert.equal(e.leaveType, null);
    assert.equal(e.leavePaid, null);
  });
});
