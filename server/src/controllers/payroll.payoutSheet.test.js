import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import PayRun from '../models/PayRun.js';
import LedgerLock from '../models/LedgerLock.js';
import StaffEmployment from '../models/StaffEmployment.js';
import DailyAttendance from '../models/DailyAttendance.js';
import * as ctrl from './payroll.controller.js';
import {
  wipe, seedRestaurant, seedPerson, seedWholeMonth, mockRes, next, ownerReq,
} from '../services/__tests__/payrollFixtures.js';

let mongo, rid, staffId;
const approvedRun = async () => {
  const c = mockRes();
  await ctrl.computeRun(ownerReq(rid, { params: { year: '2026', month: '9' } }), c, next);
  const a = mockRes();
  await ctrl.approveRun(ownerReq(rid, { params: { runId: String(c.body.run._id) } }), a, next);
  return a.body.run;
};
const sheet = async (runId) => {
  const res = mockRes();
  await ctrl.payoutSheet(ownerReq(rid, { params: { runId: String(runId) } }), res, next);
  return res;
};

before(async () => {
  mongo = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongo.getUri());
  await Promise.all([PayRun.init(), LedgerLock.init()]);
});
after(async () => { await mongoose.disconnect(); await mongo.stop(); });
beforeEach(async () => {
  await wipe();
  rid = await seedRestaurant();
  ({ staffId } = await seedPerson(rid, 'Ramesh'));
  await StaffEmployment.updateOne({ staffId }, { $set: { bankAccountNumber: '123456789012', bankIfsc: 'HDFC0001234' } });
  await seedWholeMonth(rid, [staffId]);
});

describe('GET /:runId/payout-sheet', () => {
  test('an approved run exports a CSV with a header and one row per person', async () => {
    const run = await approvedRun();
    const res = await sheet(run._id);
    assert.equal(res.statusCode, 200);
    assert.equal(res.headers['Content-Type'], 'text/csv; charset=utf-8');
    assert.match(res.headers['Content-Disposition'], /attachment; filename="payout-2026-09\.csv"/);
    const lines = String(res.body).trim().split('\n');
    assert.equal(lines[0].trim(), 'name,accountNumber,ifsc,amount,reference');
    assert.equal(lines.length, 2);
    // A6: the account number is prefixed with a leading tab so a spreadsheet
    // reads it as text, not a number coerced to scientific notation.
    assert.match(lines[1], /Ramesh,\t123456789012,HDFC0001234,30000/);
  });

  // A6: an 18-digit account number with leading zeros — the exact shape
  // Excel/Sheets render as `1.23457E+17`, keeping 15 significant digits and
  // dropping leading zeros, if it is not forced to text — comes out of the
  // endpoint with the tab and every digit intact, and a staff NAME beginning
  // `=` is still prefixed `'` (csvSafe still guards every other column).
  test('a long account number with leading zeros survives the endpoint intact, tab and all', async () => {
    await StaffEmployment.updateOne({ staffId }, { $set: { bankAccountNumber: '000123456789012345' } });
    const { staffId: eqStaff } = await seedPerson(rid, '=cmd');
    await DailyAttendance.updateMany(
      { restaurantId: rid },
      { $push: { entries: { staffId: eqStaff, status: 'present', inTime: '09:00', lateMinutes: 0, incomplete: false } } }
    );
    await StaffEmployment.updateOne({ staffId: eqStaff }, { $set: { bankAccountNumber: '000123456789012345' } });

    const run = await approvedRun();
    const res = await sheet(run._id);
    const raw = String(res.body);
    assert.match(raw, /Ramesh,\t000123456789012345,HDFC0001234,30000/, 'the tab and all 18 digits are intact');
    assert.match(raw, /'=cmd,\t000123456789012345/, 'the NAME column is still guarded by csvSafe');
  });

  test('a draft run has no sheet — a draft is not a thing to pay from', async () => {
    const c = mockRes();
    await ctrl.computeRun(ownerReq(rid, { params: { year: '2026', month: '9' } }), c, next);
    const res = await sheet(c.body.run._id);
    assert.equal(res.statusCode, 400);
  });

  // dataExport.controller.js's csvSafe exists for exactly this: a name is
  // free text, and Excel executes a cell that starts with `=`.
  test('a name that looks like a formula is neutralised', async () => {
    const { staffId: sneaky } = await seedPerson(rid, '=HYPERLINK("http://x","clickme")');
    // Not another seedWholeMonth(rid, ...) call: DailyAttendance has a unique
    // (restaurantId, date) index and beforeEach already locked every day of
    // the month for this restaurant, so a second seed for the same rid would
    // collide on the same 30 dates. Add this person's entry to the days
    // already locked instead of re-creating them.
    await DailyAttendance.updateMany(
      { restaurantId: rid },
      { $push: { entries: { staffId: sneaky, status: 'present', inTime: '09:00', lateMinutes: 0, incomplete: false } } }
    );
    const run = await approvedRun();
    const res = await sheet(run._id);
    assert.match(String(res.body), /"'=HYPERLINK/, 'the cell must be prefixed so a spreadsheet treats it as text');
  });

  // A4: same guard as the payslip — a half-approved run (approved status,
  // `approval.ledgerApplied: false`) must refuse the payout sheet too, since
  // `line.netPay` on it is still the unlocked preview figure.
  test('a half-approved run (approved but ledger not applied) refuses a payout sheet', async () => {
    const run = await approvedRun();
    await PayRun.updateOne({ _id: run._id }, { $set: { 'approval.ledgerApplied': false } });

    const res = await sheet(run._id);
    assert.equal(res.statusCode, 409);
    assert.equal(res.body.error, 'This pay run is not fully approved yet — approve it again to finish');
  });

  test("another restaurant's run does not resolve", async () => {
    const run = await approvedRun();
    const other = await seedRestaurant();
    const res = mockRes();
    await ctrl.payoutSheet(ownerReq(other, { params: { runId: String(run._id) } }), res, next);
    assert.equal(res.statusCode, 404);
  });
});
