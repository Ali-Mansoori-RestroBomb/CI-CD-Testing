// server/src/controllers/payroll.compute.test.js
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import PayRun from '../models/PayRun.js';
import * as ctrl from './payroll.controller.js';
import {
  wipe, seedRestaurant, seedPerson, seedWholeMonth, mockRes, next, ownerReq,
} from '../services/__tests__/payrollFixtures.js';

let mongo, rid, staffId;
const compute = (y = 2026, m = 9) => {
  const res = mockRes();
  return ctrl.computeRun(ownerReq(rid, { params: { year: String(y), month: String(m) } }), res, next).then(() => res);
};

before(async () => {
  mongo = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongo.getUri());
  await PayRun.init();
});
after(async () => { await mongoose.disconnect(); await mongo.stop(); });
beforeEach(async () => {
  await wipe();
  rid = await seedRestaurant();
  ({ staffId } = await seedPerson(rid, 'Ramesh'));
  await seedWholeMonth(rid, [staffId]);
});

/**
 * Runs `mutate()` in the window between `computeRun`'s pre-check read and its
 * final write — the same pattern `staffAdjustment.lifecycle.test.js`'s own
 * `interleave(mutate, run)` uses, adapted for a chained query: `computeRun`'s
 * pre-check is `PayRun.findOne(...).select('status').lean()`, so replacing
 * `findOne` outright with a bare Promise (as the original helper does) would
 * break the `.select()`/`.lean()` chain. Instead the returned Query's own
 * `exec` is wrapped: the real DB read happens first (so the handler still
 * sees the PRE-mutation state, exactly as a genuine race would leave it),
 * then `mutate()` runs, then the original result is handed back — landing
 * the mutation after the read but before the handler's write, without ever
 * needing two real concurrent requests.
 */
function interleaveFindOneOnce(mutate) {
  const real = PayRun.findOne;
  let fired = false;
  PayRun.findOne = function (...args) {
    if (fired) return real.apply(this, args);
    fired = true;
    const query = real.apply(this, args);
    const originalExec = query.exec.bind(query);
    query.exec = async (...execArgs) => {
      const result = await originalExec(...execArgs);
      await mutate();
      return result;
    };
    return query;
  };
  return () => { PayRun.findOne = real; };
}

describe('POST /compute', () => {
  test('creates a draft with lines, totals and the rules it used', async () => {
    const res = await compute();
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.run.status, 'draft');
    assert.equal(res.body.run.lines.length, 1);
    assert.equal(res.body.run.totals.netPay, 30000);
    assert.equal(res.body.run.rulesSnapshot.latesPerDayCut, 3);
    assert.equal(String(res.body.run.computedBy), rid);
  });

  test('recomputing replaces the draft in place — never a second run for the month', async () => {
    await compute();
    const first = await PayRun.findOne({ restaurantId: rid }).lean();
    await seedPerson(rid, 'Sunita');
    const res = await compute();
    assert.equal(await PayRun.countDocuments({ restaurantId: rid }), 1);
    assert.equal(String(res.body.run._id), String(first._id));
    assert.equal(res.body.run.lines.length, 2);
  });

  test('a future month is refused — attendance records what happened', async () => {
    const res = await compute(2099, 1);
    assert.equal(res.statusCode, 400);
    assert.match(res.body.error, /future/i);
  });

  test('a malformed period is refused before anything is read', async () => {
    for (const [y, m] of [['abcd', '9'], ['2026', '13'], ['2026', '0']]) {
      const res = mockRes();
      await ctrl.computeRun(ownerReq(rid, { params: { year: y, month: m } }), res, next);
      assert.equal(res.statusCode, 400, `${y}-${m} must be refused`);
    }
  });

  test('an APPROVED run is not recomputable — its figures are the money that moved', async () => {
    await compute();
    await PayRun.updateOne({ restaurantId: rid }, { $set: { status: 'approved' } });
    const res = await compute();
    assert.equal(res.statusCode, 409);
    assert.match(res.body.error, /approved/i);
  });

  /**
   * The pre-check only gives a FRIENDLY refusal on the common path — it is
   * not what makes recompute safe. `buildDraft` reads several collections
   * and takes real time, and an approval can land in that gap. Without a
   * conditional final write, `computeRun`'s `$set` (which includes
   * `status: 'draft'`, a reset `approval`, and cleared `paidAt`/
   * `paymentMode`/`expenseId`) would silently revert the approved run to
   * draft — while the C1 ledger rows written against that approval remain,
   * orphaned. The single-threaded tests above cannot see this: they never
   * interleave the read and the write. This one forces the interleaving.
   */
  test('an approval landing between the read and the write is not overwritten', async () => {
    await compute();
    const restore = interleaveFindOneOnce(() => PayRun.updateOne(
      { restaurantId: rid, 'period.year': 2026, 'period.month': 9 },
      {
        $set: {
          status: 'approved',
          approval: {
            status: 'approved', by: rid, byName: 'Owner', at: new Date(), ledgerApplied: true,
          },
          paidAt: null,
        },
      }
    ));
    let res;
    try {
      res = await compute();
    } finally {
      restore();
    }
    assert.equal(res.statusCode, 409);

    const after = await PayRun.findOne({ restaurantId: rid }).lean();
    assert.equal(after.status, 'approved', 'the run must stay approved, not revert to draft');
    assert.equal(after.approval.status, 'approved');
    assert.equal(after.approval.ledgerApplied, true, 'the ledger-applied flag must survive the recompute attempt');
    assert.equal(await PayRun.countDocuments({ restaurantId: rid }), 1, 'no second run for the month');
  });
});

describe('GET /, GET /:runId, DELETE /:runId', () => {
  test('the list is newest first and carries no lines', async () => {
    await compute(2026, 8);
    await compute(2026, 9);
    const res = mockRes();
    await ctrl.listRuns(ownerReq(rid), res, next);
    assert.deepEqual(res.body.runs.map((r) => r.period.month), [9, 8]);
    assert.equal(res.body.runs[0].lines, undefined, 'the list must not ship every wage in the store');
    assert.equal(res.body.runs[0].totals.netPay, 30000);
  });

  test('reading one run returns its lines', async () => {
    const created = (await compute()).body.run;
    const res = mockRes();
    await ctrl.getRun(ownerReq(rid, { params: { runId: String(created._id) } }), res, next);
    assert.equal(res.body.run.lines.length, 1);
  });

  test("another restaurant's run does not resolve", async () => {
    const created = (await compute()).body.run;
    const other = await seedRestaurant();
    const res = mockRes();
    await ctrl.getRun(ownerReq(other, { params: { runId: String(created._id) } }), res, next);
    assert.equal(res.statusCode, 404);
  });

  test('a draft is deletable — it has written nothing', async () => {
    const created = (await compute()).body.run;
    const res = mockRes();
    await ctrl.deleteRun(ownerReq(rid, { params: { runId: String(created._id) } }), res, next);
    assert.equal(res.statusCode, 200);
    assert.equal(await PayRun.countDocuments({ restaurantId: rid }), 0);
  });

  test('an approved run is permanent', async () => {
    const created = (await compute()).body.run;
    await PayRun.updateOne({ _id: created._id }, { $set: { status: 'approved' } });
    const res = mockRes();
    await ctrl.deleteRun(ownerReq(rid, { params: { runId: String(created._id) } }), res, next);
    assert.equal(res.statusCode, 409);
    assert.equal(await PayRun.countDocuments({ restaurantId: rid }), 1);
  });
});
