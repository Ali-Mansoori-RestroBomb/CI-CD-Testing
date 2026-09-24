// server/src/controllers/payroll.pay.test.js
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import PayRun from '../models/PayRun.js';
import LedgerLock from '../models/LedgerLock.js';
import Expense from '../models/Expense.js';
import ExpenseCategory from '../models/ExpenseCategory.js';
import StaffAdjustment from '../models/StaffAdjustment.js';
import { monthBounds } from '../services/payrollPeriod.service.js';
import * as ctrl from './payroll.controller.js';
import {
  wipe, seedRestaurant, seedPerson, seedWholeMonth, salaryCategory, mockRes, next, ownerReq,
} from '../services/__tests__/payrollFixtures.js';

let mongo, rid, staffId;

const approvedRun = async () => {
  const c = mockRes();
  await ctrl.computeRun(ownerReq(rid, { params: { year: '2026', month: '9' } }), c, next);
  const a = mockRes();
  await ctrl.approveRun(ownerReq(rid, { params: { runId: String(c.body.run._id) } }), a, next);
  return a.body.run;
};
const pay = async (runId, body = { paymentMode: 'bank' }) => {
  const res = mockRes();
  await ctrl.payRun(ownerReq(rid, { params: { runId: String(runId) }, body }), res, next);
  return res;
};

/**
 * Deterministic interleaving of `payRun`'s claim, matching Task 6's
 * `pauseFirstApprovalCas` (payroll.approve.test.js): wrap the returned
 * Query's own `exec` rather than replace the finder, so `.lean()` chaining
 * on the real call survives. Pauses the FIRST caller to reach
 * `PayRun.findOneAndUpdate` right before it executes, and gives the test a
 * signal (`paused`) for when that has happened, plus a `release()` to let it
 * continue. Any later invocation within the same test passes straight
 * through untouched.
 */
function pauseFirstPayCas() {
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
  await Promise.all([PayRun.init(), LedgerLock.init()]);
});
after(async () => { await mongoose.disconnect(); await mongo.stop(); });
beforeEach(async () => {
  await wipe();
  await LedgerLock.deleteMany({});
  rid = await seedRestaurant();
  ({ staffId } = await seedPerson(rid, 'Ramesh'));
  await seedWholeMonth(rid, [staffId]);
  await salaryCategory(rid);
});

describe('POST /:runId/pay', () => {
  test('posts ONE expense for the net total, under the labour category', async () => {
    const run = await approvedRun();
    const res = await pay(run._id);
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.run.status, 'paid');
    assert.ok(res.body.run.paidAt);
    assert.equal(res.body.run.paymentMode, 'bank');

    const expenses = await Expense.find({ restaurantId: rid }).lean();
    assert.equal(expenses.length, 1, 'one expense for the run, not one per person');
    assert.equal(expenses[0].amount, 30000);
    assert.equal(expenses[0].type, 'expense');
    assert.equal(expenses[0].paymentMode, 'bank');
    assert.equal(expenses[0].approval.status, 'approved');
    const cat = await ExpenseCategory.findById(expenses[0].category).lean();
    assert.equal(cat.pnlGroup, 'labour', 'this is the whole point — Labour % stops being typed in');
    assert.equal(String(res.body.run.expenseId), String(expenses[0]._id));
  });

  // A1: the expense is the wage EARNED (Σ grossBeforeRecovery), not net pay.
  // An advance recovery makes net pay diverge from gross — this run pays
  // Ramesh 30000 in wages and recovers 4000 of an earlier advance, so net is
  // 26000 but the labour cost is still the full 30000 earned.
  test('the expense posts the wage EARNED (Σ grossBeforeRecovery), not net pay — an advance recovery must not shrink Labour %', async () => {
    await StaffAdjustment.create({
      restaurantId: rid, staffId, kind: 'advance', amount: 4000, paymentMode: 'cash',
      approval: { status: 'approved' },
    });
    const run = await approvedRun();
    assert.equal(run.totals.netPay, 26000, 'sanity: net pay is depressed by the recovery');
    assert.equal(run.lines[0].grossBeforeRecovery, 30000, 'sanity: gross is the full wage earned');

    const res = await pay(run._id);
    assert.equal(res.statusCode, 200);
    const expenses = await Expense.find({ restaurantId: rid }).lean();
    assert.equal(expenses.length, 1);
    assert.equal(expenses[0].amount, 30000, 'the wage earned, not the 26000 net pay');
  });

  // A1: `needsExpense` must switch to the same figure — a run whose net is 0
  // because an advance recovered the entire wage still has a labour cost.
  test('a run recovered down to zero net pay still posts an expense for the wage earned', async () => {
    await StaffAdjustment.create({
      restaurantId: rid, staffId, kind: 'advance', amount: 30000, paymentMode: 'cash',
      approval: { status: 'approved' },
    });
    const run = await approvedRun();
    assert.equal(run.totals.netPay, 0, 'sanity: the whole wage was recovered');
    assert.equal(run.lines[0].grossBeforeRecovery, 30000, 'sanity: the labour cost is still the full wage');

    const res = await pay(run._id);
    assert.equal(res.statusCode, 200);
    assert.ok(res.body.run.expenseId, 'a run with zero net pay but real gross still needs an expense');
    const expenses = await Expense.find({ restaurantId: rid }).lean();
    assert.equal(expenses.length, 1);
    assert.equal(expenses[0].amount, 30000);
  });

  // A2: a cash pay run must not be charged against that day's till — the
  // expense is a month of wages, not a same-day cash event.
  test('the payroll expense is always posted against the reserve, never the drawer', async () => {
    const run = await approvedRun();
    const res = await pay(run._id, { paymentMode: 'cash' });
    assert.equal(res.statusCode, 200);
    const expenses = await Expense.find({ restaurantId: rid }).lean();
    assert.equal(expenses.length, 1);
    assert.equal(expenses[0].cashSource, 'reserve', 'never counted against the drawer, cash or otherwise');
  });

  // A3: the expense is dated to the month it PAYS FOR (accrual), not the day
  // it was paid — otherwise Labour % lands in the month after the one it
  // describes.
  test('the payroll expense is dated to the last day of the period it pays for, not the day it was paid', async () => {
    const run = await approvedRun();
    const res = await pay(run._id);
    assert.equal(res.statusCode, 200);
    const expenses = await Expense.find({ restaurantId: rid }).lean();
    assert.equal(expenses.length, 1);
    const expected = monthBounds(2026, 9).to;
    assert.equal(new Date(expenses[0].occurredAt).toISOString(), expected.toISOString());
    assert.notEqual(
      new Date(expenses[0].occurredAt).toISOString(), new Date(res.body.run.paidAt).toISOString(),
      'occurredAt must not equal paidAt — the run keeps paidAt separately for cash flow',
    );
  });

  test('paying twice is refused and posts no second expense', async () => {
    const run = await approvedRun();
    await pay(run._id);
    const again = await pay(run._id);
    assert.equal(again.statusCode, 409);
    assert.equal(await Expense.countDocuments({ restaurantId: rid }), 1);
  });

  test('a DRAFT run cannot be paid', async () => {
    const c = mockRes();
    await ctrl.computeRun(ownerReq(rid, { params: { year: '2026', month: '9' } }), c, next);
    const res = await pay(c.body.run._id);
    assert.equal(res.statusCode, 409);
    assert.equal(await Expense.countDocuments({ restaurantId: rid }), 0);
  });

  test('an approved run whose ledger was never consumed cannot be paid', async () => {
    const run = await approvedRun();
    await PayRun.updateOne({ _id: run._id }, { $set: { 'approval.ledgerApplied': false } });
    const res = await pay(run._id);
    assert.equal(res.statusCode, 409);
    assert.match(res.body.error, /approv/i);
  });

  test('an invalid payment mode is refused — including the ledger-only one', async () => {
    const run = await approvedRun();
    for (const mode of ['payroll', 'crypto', '', undefined]) {
      const res = await pay(run._id, { paymentMode: mode });
      assert.equal(res.statusCode, 400, `${mode} must be refused`);
    }
    assert.equal(await Expense.countDocuments({ restaurantId: rid }), 0);
  });

  test('a missing Salary / Wages category is a 400 that says what to do, and the run stays approved', async () => {
    await ExpenseCategory.deleteMany({});
    const run = await approvedRun();
    const res = await pay(run._id);
    assert.equal(res.statusCode, 400);
    assert.match(res.body.error, /Salary \/ Wages/);
    assert.equal((await PayRun.findById(run._id).lean()).status, 'approved');
  });

  // A1 changed what "nothing to pay" means: `needsExpense` now reads
  // `grossBeforeRecovery`, not `netPay` (a net-only zero, e.g. from a full
  // advance recovery, still has a labour cost — see the dedicated test
  // above). A truly empty run is one with no gross either.
  test('a run with nothing to pay is marked paid and posts no expense', async () => {
    const run = await approvedRun();
    await PayRun.updateOne(
      { _id: run._id },
      { $set: { 'totals.netPay': 0, 'lines.0.netPay': 0, 'lines.0.grossBeforeRecovery': 0 } },
    );
    const res = await pay(run._id);
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.run.status, 'paid');
    assert.equal(res.body.run.expenseId, null);
    assert.equal(await Expense.countDocuments({ restaurantId: rid }), 0);
  });

  // Same window as approve's: the status CAS lands, the expense does not.
  test('re-paying a paid run with no expense posts the missing one', async () => {
    const run = await approvedRun();
    await pay(run._id);
    const expense = await Expense.findOne({ restaurantId: rid }).lean();
    await Expense.deleteMany({});
    await PayRun.updateOne({ _id: run._id }, { $set: { expenseId: null } });

    const res = await pay(run._id);
    assert.equal(res.statusCode, 200);
    const posted = await Expense.find({ restaurantId: rid }).lean();
    assert.equal(posted.length, 1);
    assert.equal(posted[0].amount, expense.amount);
    assert.ok(res.body.run.expenseId);
    // The whole point of pre-allocating the id: the run must name the ONE
    // expense that exists, not merely some truthy id.
    assert.equal(String(res.body.run.expenseId), String(posted[0]._id));
  });

  // The orphan the pre-allocated-id design exists to repair: `expenseId` is
  // still set (unlike the test above, which nulls it out), but the Expense
  // document behind it is gone — a crash between the claim landing and the
  // create committing, simulated here by deleting only the Expense.
  test('a claimed id with no Expense behind it is repaired under the SAME id, not a new one', async () => {
    const run = await approvedRun();
    await pay(run._id);
    const original = await Expense.findOne({ restaurantId: rid }).lean();
    await Expense.deleteOne({ _id: original._id }); // orphan: run.expenseId still points at it

    const res = await pay(run._id);
    assert.equal(res.statusCode, 200);
    const posted = await Expense.find({ restaurantId: rid }).lean();
    assert.equal(posted.length, 1, 'exactly one expense exists — a repair, not a second row');
    assert.equal(String(posted[0]._id), String(original._id), 'recreated under the SAME id the run already named');
    assert.equal(posted[0].amount, original.amount);
    assert.equal(String(res.body.run.expenseId), String(original._id));
  });

  // THE load-bearing case: two repair calls racing a run that is `paid` with
  // `expenseId: null` must not both win the right to create. Pauses the
  // first caller's claim (`PayRun.findOneAndUpdate`) until the second has
  // already won it — the same technique `payroll.approve.test.js` uses to
  // force its own compare-and-set to decide a winner.
  test('two concurrent repairs of the same unclaimed paid run post exactly one expense', async () => {
    const run = await approvedRun();
    await pay(run._id);
    await Expense.deleteMany({});
    await PayRun.updateOne({ _id: run._id }, { $set: { expenseId: null } });

    const { paused, release, restore } = pauseFirstPayCas();
    let firstRes;
    const firstDone = pay(run._id).then((r) => { firstRes = r; });
    let secondRes;
    try {
      await paused; // the first caller's claim has fired and is now held open
      secondRes = await pay(run._id); // unblocked — reaches the claim first and wins it
      release();
      await firstDone;
    } finally {
      restore();
    }

    assert.equal(secondRes.statusCode, 200, 'the call that actually wrote the claim first succeeds');
    assert.equal(firstRes.statusCode, 200, 'the loser also reports success — the expense is the winner\'s to have created');

    const posted = await Expense.find({ restaurantId: rid }).lean();
    assert.equal(posted.length, 1, 'exactly one expense, never two, from the race');
    assert.equal(String(firstRes.body.run.expenseId), String(posted[0]._id));
    assert.equal(String(secondRes.body.run.expenseId), String(posted[0]._id));
  });
});
