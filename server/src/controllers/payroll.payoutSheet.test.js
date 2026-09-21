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
    assert.match(lines[1], /Ramesh,123456789012,HDFC0001234,30000/);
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

  test("another restaurant's run does not resolve", async () => {
    const run = await approvedRun();
    const other = await seedRestaurant();
    const res = mockRes();
    await ctrl.payoutSheet(ownerReq(other, { params: { runId: String(run._id) } }), res, next);
    assert.equal(res.statusCode, 404);
  });
});
