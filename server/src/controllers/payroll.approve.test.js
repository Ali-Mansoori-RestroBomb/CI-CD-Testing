// server/src/controllers/payroll.approve.test.js
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import PayRun from '../models/PayRun.js';
import LedgerLock from '../models/LedgerLock.js';
import StaffAdjustment from '../models/StaffAdjustment.js';
import DailyAttendance from '../models/DailyAttendance.js';
import Restaurant from '../models/Restaurant.js';
import * as ctrl from './payroll.controller.js';
import * as adjustments from './staffAdjustment.controller.js';
import {
  utc, wipe, seedRestaurant, seedPerson, seedWholeMonth, mockRes, next, ownerReq,
} from '../services/__tests__/payrollFixtures.js';

let mongo, rid, staffId;

const compute = async () => {
  const res = mockRes();
  await ctrl.computeRun(ownerReq(rid, { params: { year: '2026', month: '9' } }), res, next);
  return res.body.run;
};
const approve = async (runId) => {
  const res = mockRes();
  await ctrl.approveRun(ownerReq(rid, { params: { runId: String(runId) } }), res, next);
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
  await LedgerLock.deleteMany({});
  rid = await seedRestaurant();
  ({ staffId } = await seedPerson(rid, 'Ramesh'));
  await seedWholeMonth(rid, [staffId]);
});

describe('POST /:runId/approve', () => {
  test('freezes the figures and marks the ledger consumed', async () => {
    const draft = await compute();
    const res = await approve(draft._id);
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.run.status, 'approved');
    assert.equal(res.body.run.approval.ledgerApplied, true);
    assert.equal(res.body.run.approval.byName, 'Owner');
    assert.ok(res.body.run.approval.at);
  });

  test('a rules edit AFTER approval does not restate the run', async () => {
    const draft = await compute();
    await approve(draft._id);
    await Restaurant.updateOne({ _id: rid }, { $set: { 'settings.payroll.monthlyDaysBasis': 'fixed_30', 'settings.payroll.absenceDeduction': 'none' } });

    const res = mockRes();
    await ctrl.getRun(ownerReq(rid, { params: { runId: String(draft._id) } }), res, next);
    assert.equal(res.body.run.rulesSnapshot.monthlyDaysBasis, 'calendar');
    assert.equal(res.body.run.totals.netPay, 30000);
  });

  test('the second approval is refused by the compare-and-set', async () => {
    const draft = await compute();
    await approve(draft._id);
    const again = await approve(draft._id);
    assert.equal(again.statusCode, 409);
    assert.equal(await StaffAdjustment.countDocuments({ restaurantId: rid, kind: 'repayment' }), 0);
  });

  test('recovery happens once, from balances re-derived at approval — not from the draft', async () => {
    const draft = await compute();
    // An advance approved AFTER the draft was previewed: approval must see it.
    await StaffAdjustment.create({
      restaurantId: rid, staffId, kind: 'advance', amount: 4000, paymentMode: 'cash',
      approval: { status: 'approved' },
    });

    const res = await approve(draft._id);
    const line = res.body.run.lines[0];
    assert.equal(line.advanceRecovered, 4000, 'the draft previewed 0; approval commits what is true now');
    assert.equal(line.netPay, 26000);
    assert.equal(res.body.run.totals.advanceRecovered, 4000);
    assert.equal(res.body.run.totals.netPay, 26000);
  });

  test('a blocker refuses approval and names the dates', async () => {
    await DailyAttendance.updateOne({ restaurantId: rid, date: utc(12) }, { $set: { 'entries.0.incomplete': true } });
    const draft = await compute();
    const res = await approve(draft._id);
    assert.equal(res.statusCode, 400);
    assert.match(res.body.error, /incomplete/i);
    assert.ok(res.body.blockers.some((b) => String(b.date).startsWith('2026-09-12')));
    assert.equal((await PayRun.findById(draft._id).lean()).status, 'draft', 'nothing is frozen');
  });

  test('a month nobody locked cannot be approved', async () => {
    await DailyAttendance.deleteMany({ restaurantId: rid });
    const draft = await compute();
    const res = await approve(draft._id);
    assert.equal(res.statusCode, 400);
    assert.match(JSON.stringify(res.body.blockers), /no_attendance/);
  });

  test('an already-paid run is refused', async () => {
    const draft = await compute();
    await approve(draft._id);
    await PayRun.updateOne({ _id: draft._id }, { $set: { status: 'paid', paidAt: new Date() } });
    const res = await approve(draft._id);
    assert.equal(res.statusCode, 409);
  });

  // The window the `ledgerApplied` flag exists for: the CAS landed, the ledger
  // did not. A retry must finish the job rather than leave the month stranded.
  test('resumes an approved run whose ledger was never consumed', async () => {
    const draft = await compute();
    await StaffAdjustment.create({
      restaurantId: rid, staffId, kind: 'advance', amount: 3000, paymentMode: 'cash',
      approval: { status: 'approved' },
    });
    await PayRun.updateOne({ _id: draft._id }, {
      $set: { status: 'approved', 'approval.status': 'approved', 'approval.at': new Date(), 'approval.ledgerApplied': false },
    });

    const res = await approve(draft._id);
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.run.approval.ledgerApplied, true);
    assert.equal(await StaffAdjustment.countDocuments({ restaurantId: rid, kind: 'repayment' }), 1);
  });

  // The assertion shape staffAdjustment.lifecycle.test.js uses: exactly one
  // write lands first, and the money reconciles whichever order they arrive in.
  test('a repayment approved by a human at the same moment cannot double-recover', async () => {
    const adv = await StaffAdjustment.create({
      restaurantId: rid, staffId, kind: 'advance', amount: 5000, paymentMode: 'cash',
      approval: { status: 'approved' },
    });
    const pendingRepayment = await StaffAdjustment.create({
      restaurantId: rid, staffId, kind: 'repayment', amount: 5000, paymentMode: 'cash',
      approval: { status: 'pending' },
    });
    const draft = await compute();

    const humanRes = mockRes();
    const [runRes] = await Promise.all([
      approve(draft._id),
      adjustments.approveAdjustment(
        ownerReq(rid, { params: { id: String(pendingRepayment._id) } }), humanRes, next,
      ),
    ]);

    const rows = await StaffAdjustment.find({ restaurantId: rid }).lean();
    const { computeBalances } = await import('../services/adjustmentBalance.service.js');
    const { advanceOutstanding, overRecovered } = computeBalances(rows);
    const repaid = rows
      .filter((r) => r.kind === 'repayment' && r.approval.status === 'approved' && !r.voided.isVoided)
      .reduce((s, r) => s + r.amount, 0);

    assert.ok(repaid <= adv.amount, `repayments (${repaid}) must never exceed the advance (${adv.amount})`);
    assert.equal(overRecovered, 0);
    assert.equal(advanceOutstanding, adv.amount - repaid);
    assert.equal(runRes.statusCode, 200);
  });
});
