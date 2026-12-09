import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import PayRun from '../models/PayRun.js';
import LedgerLock from '../models/LedgerLock.js';
import * as ctrl from './payroll.controller.js';
import {
  wipe, seedRestaurant, seedPerson, seedWholeMonth, mockRes, next, ownerReq,
} from '../services/__tests__/payrollFixtures.js';

let mongo, rid, staffId;
const draftRun = async () => {
  const res = mockRes();
  await ctrl.computeRun(ownerReq(rid, { params: { year: '2026', month: '9' } }), res, next);
  return res.body.run;
};
const slip = async (runId, sid) => {
  const res = mockRes();
  await ctrl.payslip(ownerReq(rid, { params: { runId: String(runId), staffId: String(sid) } }), res, next);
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
  await seedWholeMonth(rid, [staffId]);
});

describe('GET /:runId/payslip/:staffId', () => {
  // A draft payslip is a document that can change after somebody has been
  // handed it.
  test('a draft run has no payslips', async () => {
    const run = await draftRun();
    const res = await slip(run._id, staffId);
    assert.equal(res.statusCode, 400);
    assert.match(res.body.error, /approved/i);
  });

  test('an approved run returns a PDF with a filename', async () => {
    const run = await draftRun();
    const a = mockRes();
    await ctrl.approveRun(ownerReq(rid, { params: { runId: String(run._id) } }), a, next);

    const res = await slip(run._id, staffId);
    assert.equal(res.statusCode, 200);
    assert.equal(res.headers['Content-Type'], 'application/pdf');
    assert.match(res.headers['Content-Disposition'], /attachment; filename="payslip-.*2026-09\.pdf"/);
    assert.equal(res.body.subarray(0, 4).toString(), '%PDF');
  });

  test('somebody with no line on this run gets a 404, not an empty slip', async () => {
    const run = await draftRun();
    const a = mockRes();
    await ctrl.approveRun(ownerReq(rid, { params: { runId: String(run._id) } }), a, next);
    const res = await slip(run._id, new mongoose.Types.ObjectId());
    assert.equal(res.statusCode, 404);
  });

  // A4: `approveRun` flips draft -> approved BEFORE the ledger write, so a
  // `LedgerBusyError` mid-loop can leave an `approved` run with
  // `approval.ledgerApplied: false` and pre-ledger preview figures on its
  // lines. `payslip` must refuse that state the same way `payRun` already
  // does, not hand out a document built from unlocked numbers.
  test('a half-approved run (approved but ledger not applied) refuses a payslip', async () => {
    const run = await draftRun();
    const a = mockRes();
    await ctrl.approveRun(ownerReq(rid, { params: { runId: String(run._id) } }), a, next);
    await PayRun.updateOne({ _id: run._id }, { $set: { 'approval.ledgerApplied': false } });

    const res = await slip(run._id, staffId);
    assert.equal(res.statusCode, 409);
    assert.equal(res.body.error, 'This pay run is not fully approved yet — approve it again to finish');
  });

  test("another restaurant's run does not resolve", async () => {
    const run = await draftRun();
    const other = await seedRestaurant();
    const res = mockRes();
    await ctrl.payslip(
      ownerReq(other, { params: { runId: String(run._id), staffId: String(staffId) } }), res, next,
    );
    assert.equal(res.statusCode, 404);
  });
});
