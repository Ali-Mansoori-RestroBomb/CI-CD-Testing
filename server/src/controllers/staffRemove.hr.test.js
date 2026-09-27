// BUG-023: removing a staff member (a HARD delete of the Staff doc) left
// their StaffEmployment "employed" forever and every kept attendance row
// nameless. These pin what removal now records and what the register shows.
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, Staff, StaffEmployment, DailyAttendance, Restaurant, staffCtrl, attCtrl, rid, TODAY;
let buildPrefillEntries, FORMER_STAFF_LABEL;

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
  ({ buildPrefillEntries } = await import('../services/attendancePrefill.service.js'));
  ({ FORMER_STAFF_LABEL } = await import('../services/staffDisplayName.service.js'));
  const { businessDateIST } = await import('../services/drawerClose.service.js');
  staffCtrl = await import('./staff.controller.js');
  attCtrl = await import('./attendance.controller.js');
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
  await StaffEmployment.create({
    restaurantId: rid, staffId: s._id, wageBasis: 'monthly', wageAmount: 15000,
    dutyStart: '09:00', dutyEnd: '17:00', ...empOver,
  });
  return s;
};

const owner = { id: 'owner', role: 'owner', restaurantId: rid };
const removeReq = (staffId) => ({ params: { restaurantId: rid, staffId: String(staffId) }, user: { ...owner, restaurantId: rid } });
const dayReq = (date) => ({ params: { restaurantId: rid, date }, user: { id: rid, role: 'owner', restaurantId: rid } });
const ymdPlus = (ymd, n) => { const d = new Date(ymd); d.setUTCDate(d.getUTCDate() + n); return d; };

describe('staff remove — HR side effects (BUG-023)', () => {
  test('records the exit (today, inclusive) and a name snapshot on StaffEmployment', async () => {
    const p = await addPerson('Ramesh');
    const res = mockRes();
    await staffCtrl.remove(removeReq(p._id), res, next);
    assert.equal(res.statusCode, 200);
    assert.equal(await Staff.countDocuments({ _id: p._id }), 0, 'Staff is still hard-deleted');

    const emp = await StaffEmployment.findOne({ staffId: p._id }).lean();
    assert.equal(emp.formerName, 'Ramesh');
    assert.equal(emp.exitedOn.toISOString().slice(0, 10), TODAY);
    assert.equal(emp.exitReason, 'Removed from the team');
  });

  test('an exit the owner already recorded earlier is not moved', async () => {
    const earlier = ymdPlus(TODAY, -5);
    const p = await addPerson('Ramesh', { exitedOn: earlier, exitReason: 'Resigned' });
    await staffCtrl.remove(removeReq(p._id), mockRes(), next);
    const emp = await StaffEmployment.findOne({ staffId: p._id }).lean();
    assert.equal(emp.exitedOn.getTime(), earlier.getTime());
    assert.equal(emp.exitReason, 'Resigned');
  });

  test('from tomorrow the removed person is off every register', async () => {
    const p = await addPerson('Ramesh');
    await staffCtrl.remove(removeReq(p._id), mockRes(), next);
    const emp = await StaffEmployment.findOne({ staffId: p._id }).lean();
    assert.equal(buildPrefillEntries([emp], ymdPlus(TODAY, 1)).length, 0);
    assert.equal(buildPrefillEntries([emp], new Date(TODAY)).length, 1, 'today stays inclusive');
  });

  test('removed before today was opened: not on today’s register at all', async () => {
    await addPerson('Sunita');
    const p = await addPerson('Ramesh');
    await staffCtrl.remove(removeReq(p._id), mockRes(), next);
    const res = mockRes();
    await attCtrl.getDay(dayReq(TODAY), res, next);
    assert.deepEqual(res.body.entries.map((e) => e.name), ['Sunita']);
  });

  test('a row kept on an open draft shows the real name, flagged former — never "Staff" or an id', async () => {
    const p = await addPerson('Ramesh');
    await attCtrl.getDay(dayReq(TODAY), mockRes(), next); // opens today with Ramesh prefilled
    await staffCtrl.remove(removeReq(p._id), mockRes(), next);

    const res = mockRes();
    await attCtrl.getDay(dayReq(TODAY), res, next);
    assert.equal(res.body.entries.length, 1, 'additive-only: the open day keeps the row');
    assert.equal(res.body.entries[0].name, 'Ramesh');
    assert.equal(res.body.entries[0].former, true);
  });

  test('a person deleted before this fix (no snapshot) reads as the former-staff label', async () => {
    const p = await addPerson('Ramesh');
    await attCtrl.getDay(dayReq(TODAY), mockRes(), next);
    await Staff.deleteOne({ _id: p._id }); // the old remove path: no snapshot written
    const res = mockRes();
    await attCtrl.getDay(dayReq(TODAY), res, next);
    assert.equal(res.body.entries[0].name, FORMER_STAFF_LABEL);
    assert.notEqual(res.body.entries[0].name, String(p._id));
  });

  test('a live person is named from Staff and not flagged', async () => {
    await addPerson('Sunita');
    const res = mockRes();
    await attCtrl.getDay(dayReq(TODAY), res, next);
    assert.equal(res.body.entries[0].name, 'Sunita');
    assert.equal(res.body.entries[0].former, false);
  });
});
