// server/src/services/payrollLedger.service.test.js
//
// The one place a pay run writes money. Everything here is about not writing it
// twice: the lease serialises a concurrent human approval, the `payRunId` stamp
// makes a replay visible, and reusing a row this run already wrote is what
// makes resuming a half-finished approval safe.
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import StaffAdjustment from '../models/StaffAdjustment.js';
import LedgerLock from '../models/LedgerLock.js';
import { applyLedgerForLine } from './payrollLedger.service.js';
import { wipe, seedRestaurant, seedPerson } from './__tests__/payrollFixtures.js';

let mongo, rid, staffId;
const payRunId = new mongoose.Types.ObjectId();
const RULES = { advanceRecoveryMode: 'full', advanceRecoveryMaxPercent: 50 };
const actor = () => ({ userId: new mongoose.Types.ObjectId(), name: 'Owner' });
const line = (over = {}) => ({ staffId, grossBeforeRecovery: 20000, adjustmentIds: [], ...over });

before(async () => {
  mongo = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongo.getUri());
  // The lease is only exclusive once its unique index exists, and the
  // duplicate-write guard this suite exercises is only real once
  // StaffAdjustment's own unique partial index (payRunId, staffId, kind) does.
  await Promise.all([LedgerLock.init(), StaffAdjustment.init()]);
});
after(async () => { await mongoose.disconnect(); await mongo.stop(); });
beforeEach(async () => {
  await wipe();
  await LedgerLock.deleteMany({});
  rid = await seedRestaurant();
  ({ staffId } = await seedPerson(rid, 'Ramesh'));
});

const advance = (amount, over = {}) => StaffAdjustment.create({
  restaurantId: rid, staffId, kind: 'advance', amount, paymentMode: 'cash',
  approval: { status: 'approved' }, ...over,
});

describe('applyLedgerForLine', () => {
  test('recovers the outstanding advance and writes one repayment row', async () => {
    await advance(5000);
    const out = await applyLedgerForLine({ restaurantId: rid, payRunId, line: line(), rules: RULES, actor: actor() });

    assert.equal(out.advanceRecovered, 5000);
    assert.equal(out.netPay, 15000);
    const rows = await StaffAdjustment.find({ restaurantId: rid, kind: 'repayment' }).lean();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].amount, 5000);
    assert.equal(rows[0].paymentMode, 'payroll');
    assert.equal(String(rows[0].payRunId), String(payRunId));
    assert.equal(rows[0].approval.status, 'approved');
    assert.equal(rows[0].recordedBy.name, 'Owner', 'attributed to the owner who approved the run');
  });

  test('recovery never exceeds the outstanding advance', async () => {
    await advance(1200);
    const out = await applyLedgerForLine({ restaurantId: rid, payRunId, line: line(), rules: RULES, actor: actor() });
    assert.equal(out.advanceRecovered, 1200);
  });

  test('recovery never drives net pay below zero, and the rest stays outstanding', async () => {
    await advance(50000);
    const out = await applyLedgerForLine({
      restaurantId: rid, payRunId, line: line({ grossBeforeRecovery: 20000 }), rules: RULES, actor: actor(),
    });
    assert.equal(out.advanceRecovered, 20000);
    assert.equal(out.netPay, 0);
    const rows = await StaffAdjustment.find({ restaurantId: rid }).lean();
    const { advanceOutstanding } = (await import('./adjustmentBalance.service.js')).computeBalances(rows);
    assert.equal(advanceOutstanding, 30000, 'the remainder rides the next run');
  });

  test('a PENDING advance is not recovered — it is a request, not a debt', async () => {
    await advance(5000, { approval: { status: 'pending' } });
    const out = await applyLedgerForLine({ restaurantId: rid, payRunId, line: line(), rules: RULES, actor: actor() });
    assert.equal(out.advanceRecovered, 0);
    assert.equal(await StaffAdjustment.countDocuments({ kind: 'repayment' }), 0);
  });

  test('capped_percent takes back only its share', async () => {
    await advance(20000);
    const out = await applyLedgerForLine({
      restaurantId: rid, payRunId, line: line(),
      rules: { advanceRecoveryMode: 'capped_percent', advanceRecoveryMaxPercent: 25 },
      actor: actor(),
    });
    assert.equal(out.advanceRecovered, 5000);
  });

  test('an over-recovery is returned as a row and the balance nets to zero', async () => {
    await advance(2000, { voided: { isVoided: true, at: new Date(), reason: 'wrong person' } });
    await StaffAdjustment.create({
      restaurantId: rid, staffId, kind: 'repayment', amount: 800, paymentMode: 'cash',
      approval: { status: 'approved' },
    });

    const out = await applyLedgerForLine({ restaurantId: rid, payRunId, line: line(), rules: RULES, actor: actor() });
    assert.equal(out.overRecoveryReturned, 800);
    assert.equal(out.netPay, 20800);

    const rows = await StaffAdjustment.find({ restaurantId: rid }).lean();
    const returned = rows.find((r) => String(r.payRunId || '') === String(payRunId));
    assert.equal(returned.kind, 'advance', 'the reversing row is an advance paid through payroll');
    assert.equal(returned.paymentMode, 'payroll');
    const { advanceOutstanding, overRecovered } = (await import('./adjustmentBalance.service.js')).computeBalances(rows);
    assert.equal(overRecovered, 0, 'nothing is still owed back to the person');
    assert.equal(advanceOutstanding, 0, 'and nothing is now owed BY them either');
  });

  test('consumed incentives are stamped paid with the run that paid them', async () => {
    const inc = await StaffAdjustment.create({
      restaurantId: rid, staffId, kind: 'incentive', amount: 500, paymentMode: 'cash',
      approval: { status: 'approved' },
    });
    const out = await applyLedgerForLine({
      restaurantId: rid, payRunId, line: line({ adjustmentIds: [inc._id] }), rules: RULES, actor: actor(),
    });

    const after = await StaffAdjustment.findById(inc._id).lean();
    assert.ok(after.paidAt, 'an incentive the run paid is no longer owed');
    assert.equal(String(after.payRunId), String(payRunId));
    assert.ok(out.adjustmentIds.map(String).includes(String(inc._id)));
  });

  test('a VOIDED incentive is not stamped paid, even if the draft counted it', async () => {
    const inc = await StaffAdjustment.create({
      restaurantId: rid, staffId, kind: 'incentive', amount: 500, paymentMode: 'cash',
      approval: { status: 'approved' }, voided: { isVoided: true, at: new Date(), reason: 'no' },
    });
    await applyLedgerForLine({
      restaurantId: rid, payRunId, line: line({ adjustmentIds: [inc._id] }), rules: RULES, actor: actor(),
    });
    assert.equal((await StaffAdjustment.findById(inc._id).lean()).paidAt, null);
  });

  // THE REPLAY TEST. Approval takes the run's CAS before it writes anything
  // here, so a crash in between leaves an approved run with an unconsumed
  // ledger — and the retry must claim nothing twice.
  test('running it twice for the same run claims nothing twice', async () => {
    await advance(5000);
    const args = { restaurantId: rid, payRunId, line: line(), rules: RULES, actor: actor() };
    const first = await applyLedgerForLine(args);
    const second = await applyLedgerForLine(args);

    assert.deepEqual(
      { a: second.advanceRecovered, n: second.netPay },
      { a: first.advanceRecovered, n: first.netPay },
      'the second pass reports the same figures',
    );
    assert.equal(await StaffAdjustment.countDocuments({ restaurantId: rid, kind: 'repayment' }), 1);
  });

  test('a DIFFERENT run cannot recover what this one already took', async () => {
    await advance(5000);
    await applyLedgerForLine({ restaurantId: rid, payRunId, line: line(), rules: RULES, actor: actor() });
    const out = await applyLedgerForLine({
      restaurantId: rid, payRunId: new mongoose.Types.ObjectId(), line: line(), rules: RULES, actor: actor(),
    });
    assert.equal(out.advanceRecovered, 0, 'the advance is already repaid');
  });

  // The lease's own docblock says it is a LEASE, not a fence, and is safe only
  // because every guarded write is ALSO a compare-and-set. This is that
  // compare-and-set: it forces the real unique index (payRunId, staffId, kind)
  // on StaffAdjustment to reject a second insert, by writing the "other
  // attempt's" row into the gap between this call's own read and its create —
  // exactly what a lease overrun (a stall or a slow primary past the 10s TTL)
  // would allow two bodies to do concurrently.
  test('a duplicate insert at the unique index reuses what the other attempt already wrote', async () => {
    await advance(5000);
    const real = StaffAdjustment.find;
    let injected = false;
    StaffAdjustment.find = function (...args) {
      const query = real.apply(this, args);
      const originalExec = query.exec.bind(query);
      query.exec = async (...execArgs) => {
        const rows = await originalExec(...execArgs);
        if (!injected) {
          injected = true;
          // Written AFTER this call's own read resolved, so `rows` here does
          // NOT include it — this call will still try to `create` its own
          // repayment row and collide with the unique index for real.
          await StaffAdjustment.create({
            restaurantId: rid, staffId, kind: 'repayment', amount: 5000, paymentMode: 'payroll',
            payRunId, approval: { status: 'approved' }, recordedBy: { name: 'A concurrent attempt', role: 'owner' },
          });
        }
        return rows;
      };
      return query;
    };
    let out;
    try {
      out = await applyLedgerForLine({ restaurantId: rid, payRunId, line: line(), rules: RULES, actor: actor() });
    } finally {
      StaffAdjustment.find = real;
    }
    assert.equal(out.advanceRecovered, 5000, "reuses the concurrent attempt's amount rather than erroring");
    assert.equal(
      await StaffAdjustment.countDocuments({ restaurantId: rid, kind: 'repayment' }), 1,
      "the unique index refused this call's own duplicate insert",
    );
  });

  test('it holds the per-person lease while it works', async () => {
    await advance(5000);
    let sawLock = false;
    // Wrap the returned Query's own `exec`, the way Task 5's
    // `interleaveFindOneOnce` (payroll.compute.test.js) does — replacing
    // `.find` itself with a bare Promise would break `.lean()`/`.select()`
    // chaining for any caller, which is exactly the footgun that shape left
    // behind for the service code.
    const real = StaffAdjustment.find;
    StaffAdjustment.find = function (...args) {
      const query = real.apply(this, args);
      const originalExec = query.exec.bind(query);
      query.exec = async (...execArgs) => {
        const rows = await originalExec(...execArgs);
        // Inside the body, the lease document must exist.
        sawLock = sawLock || (await LedgerLock.countDocuments({ key: `${rid}:${staffId}` })) === 1;
        return rows;
      };
      return query;
    };
    try {
      await applyLedgerForLine({ restaurantId: rid, payRunId, line: line(), rules: RULES, actor: actor() });
    } finally {
      StaffAdjustment.find = real;
    }
    assert.equal(sawLock, true, 'the ledger write must be serialised per person');
    assert.equal(await LedgerLock.countDocuments({ key: `${rid}:${staffId}` }), 0, 'and released afterwards');
  });
});
