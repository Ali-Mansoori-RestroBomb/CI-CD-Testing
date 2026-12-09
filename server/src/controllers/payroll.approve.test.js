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
import StaffEmployment from '../models/StaffEmployment.js';
import Expense from '../models/Expense.js';
import * as ctrl from './payroll.controller.js';
import * as adjustments from './staffAdjustment.controller.js';
import {
  utc, wipe, seedRestaurant, seedPerson, seedWholeMonth, mockRes, next, ownerReq, salaryCategory,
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

/**
 * Deterministic interleaving of the `draft -> approved` compare-and-set,
 * matching Task 5's `interleaveFindOneOnce` pattern (payroll.compute.test.js):
 * wrap the returned Query's own `exec` rather than replace the finder, so
 * `.lean()` chaining on the real call survives.
 *
 * Pauses the FIRST caller to reach `PayRun.findOneAndUpdate` right before it
 * executes, and gives the test a signal (`paused`) for when that has
 * happened, plus a `release()` to let it continue. Any later invocation
 * within the same test passes straight through untouched.
 */
function pauseFirstApprovalCas() {
  const real = PayRun.findOneAndUpdate;
  let fired = false;
  let notifyPaused;
  const paused = new Promise((resolve) => { notifyPaused = resolve; });
  let notifyRelease;
  const gate = new Promise((resolve) => { notifyRelease = resolve; });
  PayRun.findOneAndUpdate = function (...args) {
    if (fired) return real.apply(this, args);
    fired = true;
    const query = real.apply(this, args);
    const originalExec = query.exec.bind(query);
    query.exec = async (...execArgs) => {
      notifyPaused();
      await gate;
      return originalExec(...execArgs);
    };
    return query;
  };
  return {
    paused,
    release: () => notifyRelease(),
    restore: () => { PayRun.findOneAndUpdate = real; },
  };
}

before(async () => {
  mongo = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongo.getUri());
  // StaffAdjustment.init(): the unique partial index (payRunId, staffId, kind)
  // is only real once it exists — same reason the lease's own tests init it.
  await Promise.all([PayRun.init(), LedgerLock.init(), StaffAdjustment.init()]);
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
    // An advance to recover, so the repayment-count assertion below has teeth:
    // with nothing to recover, it would hold even if the run were approved
    // (and the ledger consumed) twice.
    await StaffAdjustment.create({
      restaurantId: rid, staffId, kind: 'advance', amount: 5000, paymentMode: 'cash',
      approval: { status: 'approved' },
    });
    const draft = await compute();
    await approve(draft._id);
    const again = await approve(draft._id);
    assert.equal(again.statusCode, 409);
    assert.equal(
      await StaffAdjustment.countDocuments({ restaurantId: rid, kind: 'repayment' }), 1,
      'the one repayment the first approval wrote, and no more from the second',
    );
  });

  // THE load-bearing line: two approvals racing must not both reach the
  // ledger. Sequential calls (above) are refused by the up-front
  // `approved && ledgerApplied` guard and never reach the CAS at all — this
  // test forces the actual compare-and-set to decide the loser, by pausing
  // the first caller to reach `PayRun.findOneAndUpdate` until the second has
  // already won it.
  test('two approvals racing the same draft: exactly one wins the compare-and-set', async () => {
    await StaffAdjustment.create({
      restaurantId: rid, staffId, kind: 'advance', amount: 5000, paymentMode: 'cash',
      approval: { status: 'approved' },
    });
    const draft = await compute();

    const { paused, release, restore } = pauseFirstApprovalCas();
    let firstRes;
    const firstDone = approve(draft._id).then((r) => { firstRes = r; });
    let secondRes;
    try {
      await paused; // the first caller's CAS has fired and is now held open
      secondRes = await approve(draft._id); // unblocked — reaches the CAS first and wins it
      release();
      await firstDone;
    } finally {
      restore();
    }

    assert.equal(secondRes.statusCode, 200, 'the call that actually wrote the CAS first succeeds');
    assert.equal(firstRes.statusCode, 409, "the one that arrived first but wrote last loses the compare-and-set — it is not a draft any more");
    assert.equal(
      await StaffAdjustment.countDocuments({ restaurantId: rid, kind: 'repayment' }), 1,
      'only the winner ever reached the ledger',
    );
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
    // Normalised, not `String(b.date)` directly: through real Express a `Date`
    // serialises to an ISO string on the wire, but this suite calls the
    // handler with a mock `res` that never JSON-round-trips, so `b.date` here
    // is still a native `Date` — and `Date.prototype.toString()` renders in
    // the local timezone, not UTC. `new Date(...).toISOString()` holds for
    // both a `Date` and an ISO string, i.e. for the mock and for the wire.
    assert.ok(res.body.blockers.some((b) => new Date(b.date).toISOString().startsWith('2026-09-12')));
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

describe('partial approval — blocked people are held, everyone cleared is approved', () => {
  let blocked;
  beforeEach(async () => {
    await wipe();
    await LedgerLock.deleteMany({});
    rid = await seedRestaurant();
    ({ staffId } = await seedPerson(rid, 'Ramesh'));
    ({ staffId: blocked } = await seedPerson(rid, 'Suresh', { wageBasis: undefined, wageAmount: undefined }));
    await seedWholeMonth(rid, [staffId, blocked]);
  });

  const lineOf = (run, id) => run.lines.find((l) => String(l.staffId) === String(id));

  test('approves the cleared person and holds the blocked one', async () => {
    await StaffAdjustment.create({
      restaurantId: rid, staffId, kind: 'advance', amount: 2000, paymentMode: 'cash',
      approval: { status: 'approved' },
    });
    const draft = await compute();
    const res = await approve(draft._id);

    assert.equal(res.statusCode, 200);
    const { run } = res.body;
    assert.equal(run.status, 'approved');
    assert.equal(run.approval.ledgerApplied, true);
    assert.equal(lineOf(run, staffId).held, false);
    assert.equal(lineOf(run, staffId).ledgerApplied, true);
    assert.equal(lineOf(run, staffId).advanceRecovered, 2000);
    assert.equal(lineOf(run, blocked).held, true);
    assert.equal(run.totals.headcount, 1, 'a held line is outside the totals');
    assert.equal(run.totals.netPay, 28000);
    assert.ok(run.blockers.every((b) => String(b.staffId) === String(blocked)));
    assert.match(JSON.stringify(run.blockers), /no_wage/);
  });

  test('nobody held is written to the ledger', async () => {
    await StaffAdjustment.create({
      restaurantId: rid, staffId: blocked, kind: 'advance', amount: 2000, paymentMode: 'cash',
      approval: { status: 'approved' },
    });
    const draft = await compute();
    await approve(draft._id);
    assert.equal(await StaffAdjustment.countDocuments({ restaurantId: rid, staffId: blocked, kind: 'repayment' }), 0);
  });

  test('a held person has no payslip and no payout row; the run cannot be marked paid', async () => {
    const draft = await compute();
    await approve(draft._id);

    const slip = mockRes();
    await ctrl.payslip(ownerReq(rid, { params: { runId: String(draft._id), staffId: blocked } }), slip, next);
    assert.equal(slip.statusCode, 409);

    const sheet = mockRes();
    await ctrl.payoutSheet(ownerReq(rid, { params: { runId: String(draft._id) } }), sheet, next);
    assert.equal(sheet.statusCode, 200);
    assert.match(String(sheet.body), /Ramesh/);
    assert.doesNotMatch(String(sheet.body), /Suresh/);

    await salaryCategory(rid);
    const pay = mockRes();
    await ctrl.payRun(ownerReq(rid, { params: { runId: String(draft._id) }, body: { paymentMode: 'cash' } }), pay, next);
    assert.equal(pay.statusCode, 409);
    assert.match(pay.body.error, /held/);
    assert.equal(await Expense.countDocuments({ restaurantId: rid }), 0);
  });

  test('approving again once the blocker is fixed adds the held person — and only runs the ledger for them', async () => {
    const draft = await compute();
    await approve(draft._id);

    // An advance for the ALREADY-APPROVED person, after their wages froze:
    // the supplementary approval must not reach back and recover it.
    await StaffAdjustment.create({
      restaurantId: rid, staffId, kind: 'advance', amount: 1500, paymentMode: 'cash',
      approval: { status: 'approved' },
    });
    await StaffEmployment.updateOne({ restaurantId: rid, staffId: blocked }, { $set: { wageBasis: 'monthly', wageAmount: 20000 } });

    const res = await approve(draft._id);
    assert.equal(res.statusCode, 200);
    const { run } = res.body;
    assert.equal(lineOf(run, blocked).held, false);
    assert.equal(lineOf(run, blocked).netPay, 20000);
    assert.equal(lineOf(run, staffId).netPay, 30000, 'the frozen line is untouched');
    assert.equal(run.totals.headcount, 2);
    assert.equal(run.totals.netPay, 50000);
    assert.deepEqual(run.blockers, []);
    assert.equal(run.approval.ledgerApplied, true);
    assert.equal(await StaffAdjustment.countDocuments({ restaurantId: rid, staffId, kind: 'repayment' }), 0);

    const again = await approve(draft._id);
    assert.equal(again.statusCode, 409, 'nobody left to add');
  });

  test('approving again while the held person is still blocked is refused and changes nothing', async () => {
    const draft = await compute();
    await approve(draft._id);
    const before = await PayRun.findById(draft._id).lean();

    const res = await approve(draft._id);
    assert.equal(res.statusCode, 400);
    assert.match(res.body.error, /held/i);
    const after = await PayRun.findById(draft._id).lean();
    assert.equal(String(after.updatedAt), String(before.updatedAt));
  });

  // Removed staff stay on the payroll for what they worked (BUG-022/023), so
  // removing a held person neither drops nor approves them: they stay held,
  // by name, until their blocker is fixed.
  test('a held person removed after approval stays held, by name', async () => {
    const draft = await compute();
    await approve(draft._id);
    const { default: Staff } = await import('../models/Staff.js');
    await Staff.deleteOne({ _id: blocked });

    const res = await approve(draft._id);
    assert.equal(res.statusCode, 400);
    const run = await PayRun.findById(draft._id).lean();
    assert.equal(lineOf(run, blocked).held, true);
    assert.equal(lineOf(run, blocked).name, 'Suresh');
    assert.equal(lineOf(run, staffId).held, false);
  });
});

