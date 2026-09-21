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

  // REVERSED DELIBERATELY. This asserted that a manager could not see wages.
  // Wage visibility was opened to managers on purpose — a manager running
  // attendance needs the figures they are working against. What did NOT
  // change, and is covered in 'manager access to employment' above, is that
  // only the owner can CHANGE pay.
  test('a manager sees wages and the duty pattern', async () => {
    const res = mockRes();
    await ctrl.listPeople(asRole('manager'), res, next);
    assert.equal(res.body[0].employment.wageAmount, 18000);
    assert.equal(res.body[0].employment.wageBasis, 'monthly');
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

  // Bank credentials are not wages. Wage visibility to a manager was a
  // deliberate call; nobody made that call for payment credentials, and the
  // underlying document must stay untouched by the read.
  test('a manager sees a masked account and a blank IFSC; the owner sees both in full', async () => {
    await StaffEmployment.updateOne(
      { staffId },
      { $set: { bankAccountNumber: '123456789012', bankIfsc: 'HDFC0001234' } }
    );

    const ownerRes = mockRes();
    await ctrl.listPeople(asRole('owner'), ownerRes, next);
    const ownerRow = ownerRes.body.find((p) => p.name === 'Ramesh');
    assert.equal(ownerRow.employment.bankAccountNumber, '123456789012');
    assert.equal(ownerRow.employment.bankIfsc, 'HDFC0001234');

    const managerRes = mockRes();
    await ctrl.listPeople(asRole('manager'), managerRes, next);
    const managerRow = managerRes.body.find((p) => p.name === 'Ramesh');
    assert.equal(managerRow.employment.bankAccountNumber, '••••9012');
    assert.equal(managerRow.employment.bankIfsc, '');

    const doc = await StaffEmployment.findOne({ staffId }).lean();
    assert.equal(doc.bankAccountNumber, '123456789012', 'the underlying document must be unchanged');
    assert.equal(doc.bankIfsc, 'HDFC0001234', 'the underlying document must be unchanged');
  });
});

// Managers may SEE what people earn and may set someone up — designation,
// duty pattern, weekly off — but may never CHANGE pay. The rule is about a
// real change, not about the payload mentioning wages: the edit drawer echoes
// the stored wage back on every save, so a manager saving a duty timing sends
// the existing wage untouched and must succeed.
describe('manager access to employment', () => {
  const asManager = (body) => ({
    params: { restaurantId: rid, staffId },
    user: { id: rid, role: 'manager', restaurantId: rid },
    body,
  });
  const stored = () => StaffEmployment.findOne({ staffId }).lean();

  test('a manager sees wages', async () => {
    const res = mockRes();
    await ctrl.listPeople(asManager(), res, next);
    const ramesh = res.body.find((p) => p.name === 'Ramesh');
    assert.equal(ramesh.employment.wageAmount, 18000);
    assert.equal(ramesh.employment.wageBasis, 'monthly');
  });

  test('a manager can set someone up without naming a wage at all', async () => {
    const s = await Staff.create({
      restaurantId: rid, name: 'NewHire', phone: '9333333333', passwordHash: 'x', role: 'cashier',
    });
    const res = mockRes();
    await ctrl.upsertEmployment({
      params: { restaurantId: rid, staffId: s._id.toString() },
      user: { id: rid, role: 'manager', restaurantId: rid },
      body: { designation: 'Helper', dutyStart: '10:00', dutyEnd: '18:00', weeklyOff: [1] },
    }, res, next);
    assert.equal(res.statusCode, 200);
    const doc = await StaffEmployment.findOne({ staffId: s._id }).lean();
    assert.equal(doc.dutyStart, '10:00');
    assert.equal(doc.wageAmount, undefined, 'a manager cannot set pay, so none was recorded');
  });

  test('a manager can edit duty timing while echoing the unchanged wage back', async () => {
    const res = mockRes();
    await ctrl.upsertEmployment(asManager({
      wageBasis: 'monthly', wageAmount: 18000, dutyStart: '08:00', dutyEnd: '16:00',
    }), res, next);
    assert.equal(res.statusCode, 200);
    const doc = await stored();
    assert.equal(doc.dutyStart, '08:00');
    assert.equal(doc.wageAmount, 18000);
  });

  test('a manager changing the wage amount is refused and nothing is written', async () => {
    const res = mockRes();
    await ctrl.upsertEmployment(asManager({
      wageBasis: 'monthly', wageAmount: 99999, dutyStart: '09:00', dutyEnd: '17:00',
    }), res, next);
    assert.equal(res.statusCode, 403);
    const doc = await stored();
    assert.equal(doc.wageAmount, 18000, 'the stored wage must be untouched');
  });

  test('a manager changing the wage basis is refused too', async () => {
    const res = mockRes();
    await ctrl.upsertEmployment(asManager({
      wageBasis: 'daily', wageAmount: 18000, dutyStart: '09:00', dutyEnd: '17:00',
    }), res, next);
    assert.equal(res.statusCode, 403);
    assert.equal((await stored()).wageBasis, 'monthly');
  });

  test('a manager cannot add a wage to someone who has none', async () => {
    const s = await Staff.create({
      restaurantId: rid, name: 'NoWage', phone: '9444444444', passwordHash: 'x', role: 'cashier',
    });
    await StaffEmployment.create({
      restaurantId: rid, staffId: s._id, dutyStart: '10:00', dutyEnd: '18:00',
    });
    const res = mockRes();
    await ctrl.upsertEmployment({
      params: { restaurantId: rid, staffId: s._id.toString() },
      user: { id: rid, role: 'manager', restaurantId: rid },
      body: { wageBasis: 'daily', wageAmount: 700, dutyStart: '10:00', dutyEnd: '18:00' },
    }, res, next);
    assert.equal(res.statusCode, 403);
    assert.equal((await StaffEmployment.findOne({ staffId: s._id }).lean()).wageAmount, undefined);
  });

  test('an owner still changes the wage freely', async () => {
    const res = mockRes();
    await ctrl.upsertEmployment(asRole('owner', {
      wageBasis: 'daily', wageAmount: 750, dutyStart: '09:00', dutyEnd: '17:00',
    }), res, next);
    assert.equal(res.statusCode, 200);
    const doc = await stored();
    assert.equal(doc.wageAmount, 750);
    assert.equal(doc.wageBasis, 'daily');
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

  // REVERSED DELIBERATELY, same reason as above. Kept rather than deleted
  // because it still earns its place: it proves the departed-staff path
  // projects employment the same way the active path does, rather than
  // dropping fields on the way through.
  test('a manager sees wages for departed staff too', async () => {
    await addPerson('Farida', { active: false });
    const res = mockRes();
    await ctrl.listPeople(asRole('manager'), res, next);
    const farida = res.body.find((p) => p.name === 'Farida');
    assert.equal(farida.employment.wageAmount, 600);
    assert.equal(farida.employment.wageBasis, 'daily');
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

describe('bank details', () => {
  // Same reasoning as the wage fields: a manager may set someone up, but
  // account numbers are what the payout sheet pays into, so only the owner
  // changes them. Per-field, because the route is owner-or-manager.
  test('the owner can set them and they round-trip', async () => {
    const res = mockRes();
    await ctrl.upsertEmployment(asRole('owner', {
      dutyStart: '09:00', dutyEnd: '18:00', bankAccountNumber: '123456789012', bankIfsc: 'HDFC0001234',
    }), res, next);
    assert.equal(res.statusCode, 200);
    const doc = await StaffEmployment.findOne({ staffId }).lean();
    assert.equal(doc.bankAccountNumber, '123456789012');
    assert.equal(doc.bankIfsc, 'HDFC0001234');
  });

  test('a manager cannot change an account number', async () => {
    await StaffEmployment.updateOne({ staffId }, { $set: { bankAccountNumber: '123456789012' } }, { upsert: false });
    const res = mockRes();
    await ctrl.upsertEmployment(asRole('manager', {
      dutyStart: '09:00', dutyEnd: '18:00', bankAccountNumber: '999999999999',
    }), res, next);
    assert.equal(res.statusCode, 403);
    assert.equal((await StaffEmployment.findOne({ staffId }).lean()).bankAccountNumber, '123456789012');
  });

  test('a manager resending the STORED account number is not refused', async () => {
    await StaffEmployment.updateOne({ staffId }, { $set: { bankAccountNumber: '123456789012' } });
    const res = mockRes();
    await ctrl.upsertEmployment(asRole('manager', {
      dutyStart: '09:00', dutyEnd: '18:00', bankAccountNumber: '123456789012', designation: 'Head cook',
    }), res, next);
    assert.equal(res.statusCode, 200);
  });

  // The schema stores bankIfsc upper case, so a manager's form — or a script,
  // or any future bulk-resend — that sends the same IFSC in lower case is
  // still a no-op change, not a real one. The guard must compare the
  // normalised value, not the raw one, or this trips the same "drawer
  // unusable for a manager" failure the wage-field guard exists to prevent.
  test('a manager resending the stored IFSC in lower case is not refused', async () => {
    await StaffEmployment.updateOne({ staffId }, { $set: { bankIfsc: 'HDFC0001234' } });
    const res = mockRes();
    await ctrl.upsertEmployment(asRole('manager', {
      dutyStart: '09:00', dutyEnd: '18:00', bankIfsc: 'hdfc0001234', designation: 'Head cook',
    }), res, next);
    assert.equal(res.statusCode, 200);
    const doc = await StaffEmployment.findOne({ staffId }).lean();
    assert.equal(doc.bankIfsc, 'HDFC0001234', 'stored value stays upper case and unchanged');
  });

  test('an unusable IFSC or account number is refused with 400', async () => {
    for (const body of [
      { bankIfsc: 'NOTANIFSC' }, { bankAccountNumber: '12ab' }, { bankAccountNumber: '1234567890123456789012' },
    ]) {
      const res = mockRes();
      await ctrl.upsertEmployment(asRole('owner', { dutyStart: '09:00', dutyEnd: '18:00', ...body }), res, next);
      assert.equal(res.statusCode, 400, `${JSON.stringify(body)} must be refused`);
    }
  });

  // Masking must not lock managers out of the parts of the form they DO own.
  test('a manager saving duty timings without sending any bank field still succeeds', async () => {
    await StaffEmployment.updateOne({ staffId }, { $set: { bankAccountNumber: '123456789012', bankIfsc: 'HDFC0001234' } });
    const res = mockRes();
    await ctrl.upsertEmployment(asRole('manager', {
      dutyStart: '11:00', dutyEnd: '19:00', designation: 'Head cook',
    }), res, next);
    assert.equal(res.statusCode, 200);
    const doc = await StaffEmployment.findOne({ staffId }).lean();
    assert.equal(doc.dutyStart, '11:00');
    assert.equal(doc.bankAccountNumber, '123456789012', 'untouched — the manager never sent it');
  });

  // The masked display value ("••••2345") must never be treated as an
  // acceptable resend — it is not the real number, and a manager who submits
  // it (whether by a client bug or by hand) must be refused exactly like any
  // other attempted change to a payment credential.
  test('a manager sending back the masked display value is refused 403, not written', async () => {
    await StaffEmployment.updateOne({ staffId }, { $set: { bankAccountNumber: '123456789012' } });
    const res = mockRes();
    await ctrl.upsertEmployment(asRole('manager', {
      dutyStart: '09:00', dutyEnd: '18:00', bankAccountNumber: '••••9012',
    }), res, next);
    assert.equal(res.statusCode, 403);
    assert.equal((await StaffEmployment.findOne({ staffId }).lean()).bankAccountNumber, '123456789012');
  });
});
