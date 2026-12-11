// server/src/controllers/payrollRules.endpoint.test.js
//
// The rules are the only settings in this module with their own endpoint, and
// they are owner-only. They are also the input to every figure on a payslip,
// so an unusable value is refused at the door rather than coerced: a silently
// clamped rule is a wrong payslip nobody can trace back to a save.
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import Restaurant from '../models/Restaurant.js';
import { PAYROLL_RULE_DEFAULTS } from '../services/payrollRules.service.js';
import * as ctrl from './payroll.controller.js';

let mongo, rid;
const mockRes = () => ({
  statusCode: 200, body: null,
  status(c) { this.statusCode = c; return this; },
  json(b) { this.body = b; return this; },
});
const next = (err) => { if (err) throw err; };
const req = (body = {}, role = 'owner') => ({
  params: { restaurantId: rid }, body, query: {},
  user: { id: rid, role, restaurantId: rid, name: 'Owner' },
});

before(async () => {
  mongo = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongo.getUri());
});
after(async () => { await mongoose.disconnect(); await mongo.stop(); });
beforeEach(async () => {
  await Restaurant.deleteMany({});
  const r = await Restaurant.create({
    name: 'Cafe', segment: 'cafe',
    owner: { name: 'O', email: `o${Date.now()}@x.com`, phone: '9', passwordHash: 'x' },
    plan: { tier: 'growth', isActive: true }, flags: { hrms: true },
  });
  rid = r._id.toString();
});

describe('GET /hr/payroll/rules', () => {
  test('a restaurant that has never saved rules reads the defaults', async () => {
    const res = mockRes();
    await ctrl.getRules(req(), res, next);
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body.rules, { ...PAYROLL_RULE_DEFAULTS });
  });

  test('a stored rule overrides its default and the rest stay', async () => {
    await Restaurant.updateOne({ _id: rid }, { $set: { 'settings.payroll.latesPerDayCut': 4 } });
    const res = mockRes();
    await ctrl.getRules(req(), res, next);
    assert.equal(res.body.rules.latesPerDayCut, 4);
    assert.equal(res.body.rules.paidLeavePerYear, PAYROLL_RULE_DEFAULTS.paidLeavePerYear);
  });
});

describe('PUT /hr/payroll/rules', () => {
  test('saves the knobs and round-trips them to Mongo', async () => {
    const res = mockRes();
    await ctrl.putRules(req({ rules: { latesPerDayCut: 4, absenceDeduction: 'none', monthlyDaysBasis: 'fixed_30' } }), res, next);
    assert.equal(res.statusCode, 200);
    const doc = await Restaurant.findById(rid).lean();
    assert.equal(doc.settings.payroll.latesPerDayCut, 4);
    assert.equal(doc.settings.payroll.absenceDeduction, 'none');
    assert.equal(doc.settings.payroll.monthlyDaysBasis, 'fixed_30');
    // Unmentioned knobs are written at their resolved value, not left absent —
    // `rulesSnapshot` on a run must be a complete set of rules.
    assert.equal(doc.settings.payroll.paidLeavePerYear, PAYROLL_RULE_DEFAULTS.paidLeavePerYear);
  });

  test('a value outside the enum is refused with 400 and nothing is written', async () => {
    const res = mockRes();
    await ctrl.putRules(req({ rules: { absenceDeduction: 'half' } }), res, next);
    assert.equal(res.statusCode, 400);
    assert.match(res.body.error, /absenceDeduction/);
    const doc = await Restaurant.findById(rid).lean();
    assert.equal(doc.settings?.payroll?.absenceDeduction ?? undefined, undefined);
  });

  test('a negative number is refused', async () => {
    const res = mockRes();
    await ctrl.putRules(req({ rules: { paidLeavePerYear: -1 } }), res, next);
    assert.equal(res.statusCode, 400);
  });

  // The engine only refuses values BELOW zero. An overtime multiplier of 400
  // or a 900% recovery cap resolve happily and quietly produce a payslip
  // nobody can defend, so the ceilings live here.
  test('an absurd-but-positive value is refused by the ceiling', async () => {
    for (const [key, value] of [
      ['overtimeMultiplier', 40], ['advanceRecoveryMaxPercent', 900],
      ['halfDayThresholdHours', 30], ['paidLeavePerYear', 400], ['lateGraceMinutes', 2000],
    ]) {
      const res = mockRes();
      await ctrl.putRules(req({ rules: { [key]: value } }), res, next);
      assert.equal(res.statusCode, 400, `${key}=${value} must be refused`);
    }
  });

  test('an unknown key is refused rather than stored as a rule nothing reads', async () => {
    const res = mockRes();
    await ctrl.putRules(req({ rules: { pfDeduction: true } }), res, next);
    assert.equal(res.statusCode, 400);
    assert.match(res.body.error, /pfDeduction/);
  });

  test('a caller pointed at another restaurant is refused', async () => {
    const res = mockRes();
    const foreign = { ...req({ rules: { latesPerDayCut: 4 } }) };
    foreign.user = { ...foreign.user, restaurantId: new mongoose.Types.ObjectId().toString() };
    await ctrl.putRules(foreign, res, next);
    assert.equal(res.statusCode, 403);
  });
});

// `type: { ... }` on the schema field makes `settings.payroll` an embedded
// SUBDOCUMENT under the hood, which by default carries its own `_id`.
// `putRules` never triggers this (it writes dotted `$set` keys), but a whole
// object-literal assignment — a seed script, an import utility, any `.save()`
// after `restaurant.settings.payroll = {...}` — would bake a spurious ObjectId
// into `settings.payroll._id` without `_id: false` on the field.
describe('settings.payroll has no implicit _id', () => {
  test('a whole-object-literal create does not persist settings.payroll._id', async () => {
    const r = await Restaurant.create({
      name: 'Cafe2', segment: 'cafe',
      owner: { name: 'O2', email: `o2${Date.now()}@x.com`, phone: '9', passwordHash: 'x' },
      plan: { tier: 'growth', isActive: true }, flags: { hrms: true },
      settings: { payroll: { latesPerDayCut: 5 } },
    });
    const doc = await Restaurant.findById(r._id).lean();
    assert.equal(doc.settings.payroll.latesPerDayCut, 5);
    assert.equal(doc.settings.payroll._id, undefined);
  });
});
