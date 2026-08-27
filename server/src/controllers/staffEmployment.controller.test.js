import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, Staff, StaffEmployment, Restaurant, ctrl, rid, staffId;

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
  Restaurant = (await import('../models/Restaurant.js')).default;
  ctrl = await import('./staffEmployment.controller.js');
});
after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

beforeEach(async () => {
  await Promise.all([Staff.deleteMany({}), StaffEmployment.deleteMany({}), Restaurant.deleteMany({})]);
  const r = await Restaurant.create({
    name: 'Test Cafe',
    owner: { name: 'O', email: `o${Date.now()}@x.com`, phone: '9', passwordHash: 'x' },
    plan: { tier: 'growth', isActive: true },
  });
  rid = r._id.toString();
  const s = await Staff.create({
    restaurantId: rid, name: 'Ramesh', phone: '9876543210', passwordHash: 'x', role: 'kitchen',
  });
  staffId = s._id.toString();
  await StaffEmployment.create({
    restaurantId: rid, staffId: s._id, wageBasis: 'monthly', wageAmount: 18000,
    dutyStart: '09:00', dutyEnd: '17:00',
  });
});

const asRole = (role, body) => ({
  params: { restaurantId: rid, staffId },
  user: { id: rid, role, restaurantId: rid },
  body,
});

describe('listPeople', () => {
  test('an owner sees wages', async () => {
    const res = mockRes();
    await ctrl.listPeople(asRole('owner'), res, next);
    assert.equal(res.body[0].employment.wageAmount, 18000);
    assert.equal(res.body[0].employment.wageBasis, 'monthly');
  });

  test('a manager does not see wages but does see the duty pattern', async () => {
    const res = mockRes();
    await ctrl.listPeople(asRole('manager'), res, next);
    assert.equal(res.body[0].employment.wageAmount, undefined);
    assert.equal(res.body[0].employment.wageBasis, undefined);
    assert.equal(res.body[0].employment.dutyStart, '09:00');
  });

  test('someone with no employment record is listed with employment null', async () => {
    await Staff.create({
      restaurantId: rid, name: 'Unset', phone: '9000000000', passwordHash: 'x', role: 'cashier',
    });
    const res = mockRes();
    await ctrl.listPeople(asRole('owner'), res, next);
    const unset = res.body.find((p) => p.name === 'Unset');
    assert.equal(unset.employment, null);
  });
});

describe('listPeople and departed staff', () => {
  // A person whose login is disabled has no way back onto this page today, so
  // their StaffEmployment.exitedOn can never be set and they stay permanently
  // "employed" — appearing on every future register.
  const addPerson = async (name, { active = true, employment = {} } = {}) => {
    const s = await Staff.create({
      restaurantId: rid, name, phone: String(Math.floor(1e9 + Math.random() * 8e9)),
      passwordHash: 'x', role: 'cashier',
      isActive: active, deactivatedAt: active ? null : new Date('2026-08-20T00:00:00Z'),
    });
    if (employment) {
      await StaffEmployment.create({
        restaurantId: rid, staffId: s._id, wageBasis: 'daily', wageAmount: 600,
        dutyStart: '10:00', dutyEnd: '18:00', ...employment,
      });
    }
    return s;
  };

  test('lists someone whose login is disabled but who still has an employment record', async () => {
    await addPerson('Farida', { active: false });
    const res = mockRes();
    await ctrl.listPeople(asRole('owner'), res, next);
    const farida = res.body.find((p) => p.name === 'Farida');
    assert.ok(farida, 'a departed employee must remain reachable to record their exit');
    assert.equal(farida.isActive, false);
    assert.ok(farida.deactivatedAt, 'the client needs the date to offer as a default');
  });

  test('omits a disabled login that was never set up as an employee', async () => {
    await addPerson('OldLogin', { active: false, employment: null });
    const res = mockRes();
    await ctrl.listPeople(asRole('owner'), res, next);
    assert.equal(res.body.find((p) => p.name === 'OldLogin'), undefined);
  });

  test('marks active people as active', async () => {
    const res = mockRes();
    await ctrl.listPeople(asRole('owner'), res, next);
    const ramesh = res.body.find((p) => p.name === 'Ramesh');
    assert.equal(ramesh.isActive, true);
    assert.equal(ramesh.deactivatedAt, null);
  });

  test('still hides wages from a manager now that departed staff are included', async () => {
    await addPerson('Farida', { active: false });
    const res = mockRes();
    await ctrl.listPeople(asRole('manager'), res, next);
    const json = JSON.stringify(res.body);
    for (const banned of ['wageAmount', 'wageBasis', '600', '18000']) {
      assert.equal(json.includes(banned), false, `listPeople leaked "${banned}" to a manager`);
    }
  });
});

describe('upsertEmployment', () => {
  test('creates a record for someone who had none', async () => {
    const s = await Staff.create({
      restaurantId: rid, name: 'New', phone: '9111111111', passwordHash: 'x', role: 'cashier',
    });
    const res = mockRes();
    await ctrl.upsertEmployment({
      params: { restaurantId: rid, staffId: s._id.toString() },
      user: { id: rid, role: 'owner', restaurantId: rid },
      body: { wageBasis: 'daily', wageAmount: 600, dutyStart: '10:00', dutyEnd: '22:00', weeklyOff: [1] },
    }, res, next);
    assert.equal(res.statusCode, 200);
    assert.equal(await StaffEmployment.countDocuments({ staffId: s._id }), 1);
  });

  test('updates an existing record without duplicating it', async () => {
    const res = mockRes();
    await ctrl.upsertEmployment(asRole('owner', {
      wageBasis: 'monthly', wageAmount: 20000, dutyStart: '09:00', dutyEnd: '17:00',
    }), res, next);
    assert.equal(await StaffEmployment.countDocuments({ staffId }), 1);
    const doc = await StaffEmployment.findOne({ staffId });
    assert.equal(doc.wageAmount, 20000);
  });

  test('rejects a bad wage basis', async () => {
    const res = mockRes();
    await ctrl.upsertEmployment(asRole('owner', {
      wageBasis: 'yearly', wageAmount: 1, dutyStart: '09:00', dutyEnd: '17:00',
    }), res, next);
    assert.equal(res.statusCode, 400);
  });

  test('refuses a staffId belonging to another restaurant', async () => {
    const other = await Restaurant.create({
      name: 'Other', owner: { name: 'X', email: `x${Date.now()}@x.com`, phone: '8', passwordHash: 'x' },
    });
    const stranger = await Staff.create({
      restaurantId: other._id, name: 'Stranger', phone: '9222222222', passwordHash: 'x', role: 'cashier',
    });
    const res = mockRes();
    await ctrl.upsertEmployment({
      params: { restaurantId: rid, staffId: stranger._id.toString() },
      user: { id: rid, role: 'owner', restaurantId: rid },
      body: { wageBasis: 'daily', wageAmount: 500, dutyStart: '09:00', dutyEnd: '17:00' },
    }, res, next);
    assert.equal(res.statusCode, 404);
  });

  test('a manager cannot write employment details, and the database is unmodified', async () => {
    const res = mockRes();
    await ctrl.upsertEmployment(asRole('manager', {
      wageBasis: 'monthly', wageAmount: 99999, dutyStart: '09:00', dutyEnd: '17:00',
    }), res, next);
    assert.equal(res.statusCode, 403);
    const doc = await StaffEmployment.findOne({ staffId });
    assert.equal(doc.wageAmount, 18000);
    assert.equal(doc.wageBasis, 'monthly');
  });

  test('rejects a garbage joinedOn', async () => {
    const res = mockRes();
    await ctrl.upsertEmployment(asRole('owner', {
      wageBasis: 'monthly', wageAmount: 20000, dutyStart: '09:00', dutyEnd: '17:00',
      joinedOn: 'not-a-date-lol',
    }), res, next);
    assert.equal(res.statusCode, 400);
  });

  // Only small finding from the final review that can produce a wrong payroll
  // number: isEmployedOn (attendancePrefill.service.js) reads an inverted
  // pair as "never employed on any date", so the person silently vanishes
  // from every attendance register and is paid nothing, with no error
  // anywhere until this check.
  test('rejects exitedOn earlier than joinedOn', async () => {
    const res = mockRes();
    await ctrl.upsertEmployment(asRole('owner', {
      wageBasis: 'monthly', wageAmount: 20000, dutyStart: '09:00', dutyEnd: '17:00',
      joinedOn: '2026-08-15', exitedOn: '2026-08-01',
    }), res, next);
    assert.equal(res.statusCode, 400);
    const doc = await StaffEmployment.findOne({ staffId });
    assert.equal(doc.exitedOn, null, 'the inverted pair must not be written');
  });
});
