// server/src/services/payrollPenalty.test.js
//
// Ops penalties come out of wages AFTER advance recovery, oldest first, whole
// rows only, and never take net pay below zero. What does not fit stays
// unsettled for the next run. Approval stamps exactly the rows it deducted —
// and a retried approval stamps nothing new.
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import StaffAdjustment from '../models/StaffAdjustment.js';
import LedgerLock from '../models/LedgerLock.js';
import PayRun from '../models/PayRun.js';
import OpsCase from '../models/OpsCase.js';
import { penaltiesThatFit, buildDraft, totalsFor } from './payrollRun.service.js';
import { applyLedgerForLine } from './payrollLedger.service.js';
import { computeBalances } from './adjustmentBalance.service.js';
import { applyCase, reverseCase } from './opsCases.service.js';
import * as ctrl from '../controllers/payroll.controller.js';
import {
  PERIOD, wipe, seedRestaurant, seedPerson, seedWholeMonth, mockRes, next, ownerReq,
} from './__tests__/payrollFixtures.js';

let mongo, rid, staffId;
const RULES = { advanceRecoveryMode: 'full', advanceRecoveryMaxPercent: 50 };
const actor = () => ({ userId: new mongoose.Types.ObjectId(), name: 'Owner' });
const day = (d) => new Date(Date.UTC(2026, 8, d));

before(async () => {
  mongo = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongo.getUri());
  await Promise.all([LedgerLock.init(), StaffAdjustment.init(), OpsCase.init()]);
});
after(async () => { await mongoose.disconnect(); await mongo.stop(); });
beforeEach(async () => {
  await wipe();
  await Promise.all([LedgerLock.deleteMany({}), OpsCase.deleteMany({})]);
  rid = await seedRestaurant();
  ({ staffId } = await seedPerson(rid, 'Ramesh', { wageAmount: 1000 }));
});

const advance = (amount) => StaffAdjustment.create({
  restaurantId: rid, staffId, kind: 'advance', amount, paymentMode: 'cash', approval: { status: 'approved' },
});
const penalty = (amount, occurredAt, over = {}) => StaffAdjustment.create({
  restaurantId: rid, staffId, kind: 'penalty', amount, paymentMode: 'cash', occurredAt,
  approval: { status: 'approved' }, ...over,
});
const lineFor = (draft) => draft.lines.find((l) => String(l.staffId) === String(staffId));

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

describe('penaltiesThatFit (pure)', () => {
  const row = (id, amount, d, over = {}) => ({
    _id: id, kind: 'penalty', amount, occurredAt: day(d),
    approval: { status: 'approved' }, voided: { isVoided: false }, settledAt: null, payRunId: null, ...over,
  });

  test('oldest first, whole rows while they fit', () => {
    const out = penaltiesThatFit([row('b', 100, 5), row('a', 200, 2), row('c', 50, 9)], 300);
    assert.deepEqual(out, { ids: ['a', 'b'], totalPaise: 300 });
  });

  test('stops at the first row that does not fit — never skips ahead to a smaller later one', () => {
    const out = penaltiesThatFit([row('a', 500, 1), row('b', 10, 2)], 100);
    assert.deepEqual(out, { ids: [], totalPaise: 0 });
  });

  test('ignores pending, voided, settled, already-claimed and non-penalty rows', () => {
    const out = penaltiesThatFit([
      row('pending', 10, 1, { approval: { status: 'pending' } }),
      row('voided', 10, 1, { voided: { isVoided: true } }),
      row('settled', 10, 1, { settledAt: day(3) }),
      row('claimed', 10, 1, { payRunId: 'x' }),
      row('incentive', 10, 1, { kind: 'incentive' }),
      row('ok', 10, 4),
    ], 1000);
    assert.deepEqual(out, { ids: ['ok'], totalPaise: 10 });
  });

  test('same occurredAt breaks ties by _id; nothing available takes nothing', () => {
    assert.deepEqual(penaltiesThatFit([row('b', 1, 1), row('a', 1, 1)], 2).ids, ['a', 'b']);
    assert.deepEqual(penaltiesThatFit([row('a', 1, 1)], 0), { ids: [], totalPaise: 0 });
  });

  test('paise do not drift: 0.10 + 0.20 fits exactly 0.30', () => {
    assert.deepEqual(penaltiesThatFit([row('a', 0.1, 1), row('b', 0.2, 2)], 0.3).ids, ['a', 'b']);
  });
});

describe('the pay run deducts Ops penalties', () => {
  test('penalty deducted after advance recovery', async () => {
    await seedWholeMonth(rid, [staffId]);
    await advance(300);
    const p = await penalty(100, day(3));

    const line = lineFor(await buildDraft({ restaurantId: rid, period: PERIOD }));
    assert.equal(line.grossBeforeRecovery, 1000);
    assert.equal(line.advanceRecovered, 300);
    assert.equal(line.penaltyDeducted, 100);
    assert.deepEqual(line.penaltyAdjustmentIds.map(String), [String(p._id)]);
    assert.equal(line.netPay, 600);
    assert.equal(totalsFor([line]).penalties, 100);
    assert.equal(totalsFor([line]).netPay, 600);
  });

  test('penalty larger than what is left is not taken', async () => {
    await seedWholeMonth(rid, [staffId]);
    await advance(950);
    await penalty(100, day(3));

    const run = await compute();
    const res = await approve(run._id);
    assert.equal(res.statusCode, 200);
    const line = lineFor(res.body.run);
    assert.equal(line.advanceRecovered, 950);
    assert.equal(line.penaltyDeducted, 0);
    assert.equal(line.netPay, 50);

    const [left] = await StaffAdjustment.find({ restaurantId: rid, kind: 'penalty' }).lean();
    assert.equal(left.settledAt, null);
    assert.equal(left.payRunId, null);
    const rows = await StaffAdjustment.find({ restaurantId: rid, staffId }).lean();
    assert.equal(computeBalances(rows).penaltyOwed, 100, 'carried to the next run');
  });

  test('two penalties, only the older fits', async () => {
    await seedWholeMonth(rid, [staffId]);
    await advance(500);
    const newer = await penalty(300, day(10));
    const older = await penalty(400, day(2));

    const run = await compute();
    const res = await approve(run._id);
    const line = lineFor(res.body.run);
    assert.equal(line.penaltyDeducted, 400);
    assert.deepEqual(line.penaltyAdjustmentIds.map(String), [String(older._id)]);
    assert.equal(line.netPay, 100);
    assert.equal(res.body.run.totals.penalties, 400);

    const o = await StaffAdjustment.findById(older._id).lean();
    const n = await StaffAdjustment.findById(newer._id).lean();
    assert.equal(String(o.payRunId), String(run._id));
    assert.ok(o.settledAt instanceof Date);
    assert.equal(n.payRunId, null);
    assert.equal(n.settledAt, null);
  });

  test('net pay never below zero', async () => {
    await seedWholeMonth(rid, [staffId]);
    await penalty(1000, day(1));
    await penalty(0.01, day(2));

    const line = lineFor(await buildDraft({ restaurantId: rid, period: PERIOD }));
    assert.equal(line.penaltyDeducted, 1000, 'exactly all of it fits');
    assert.equal(line.netPay, 0);

    const out = await applyLedgerForLine({
      restaurantId: rid, payRunId: new mongoose.Types.ObjectId(),
      line: { staffId, grossBeforeRecovery: 999.99, adjustmentIds: [] }, rules: RULES, actor: actor(),
    });
    assert.equal(out.penaltyDeducted, 0, 'the 1000 no longer fits, and the 0.01 behind it waits its turn');
    assert.equal(out.netPay, 999.99);
    assert.ok(out.netPay >= 0);
  });

  test('approving the run stamps exactly the deducted penalties', async () => {
    await seedWholeMonth(rid, [staffId]);
    const a = await penalty(100, day(1));
    const b = await penalty(200, day(2));
    const payRunId = new mongoose.Types.ObjectId();
    const line = { staffId, grossBeforeRecovery: 1000, adjustmentIds: [] };

    const first = await applyLedgerForLine({ restaurantId: rid, payRunId, line, rules: RULES, actor: actor() });
    assert.equal(first.penaltyDeducted, 300);
    assert.equal(first.netPay, 700);
    assert.deepEqual(first.penaltyAdjustmentIds.map(String).sort(), [String(a._id), String(b._id)].sort());
    assert.ok(!first.adjustmentIds.map(String).includes(String(a._id)), 'penalties are tracked on their own field');

    // A newer penalty approved between the first attempt and the retry must
    // NOT be stamped by the retry — the retry reuses what was stamped.
    const late = await penalty(50, day(20));
    const stampedAt = (await StaffAdjustment.findById(a._id).lean()).settledAt;
    const retry = await applyLedgerForLine({ restaurantId: rid, payRunId, line, rules: RULES, actor: actor() });
    assert.equal(retry.penaltyDeducted, 300);
    assert.equal(retry.netPay, 700);
    assert.deepEqual(retry.penaltyAdjustmentIds.map(String).sort(), first.penaltyAdjustmentIds.map(String).sort());
    assert.equal((await StaffAdjustment.findById(late._id).lean()).payRunId, null);
    assert.equal(
      (await StaffAdjustment.findById(a._id).lean()).settledAt.getTime(), stampedAt.getTime(),
      'not re-stamped',
    );

    // A penalty voided after the draft is not deducted at approval.
    const run = await compute();
    assert.equal(lineFor(run).penaltyDeducted, 50);
    await StaffAdjustment.updateOne({ _id: late._id }, { $set: { 'voided.isVoided': true } });
    const res = await approve(run._id);
    const approved = lineFor(res.body.run);
    assert.equal(approved.penaltyDeducted, 0);
    assert.equal(approved.netPay, 1000);
    assert.deepEqual(approved.penaltyAdjustmentIds, []);
    assert.equal((await StaffAdjustment.findById(late._id).lean()).payRunId, null);
    const stored = await PayRun.findById(run._id).lean();
    assert.equal(stored.totals.penalties, 0);
  });

  test('a penalty stamped by a run can no longer be reversed', async () => {
    await seedWholeMonth(rid, [staffId]);
    const c = await OpsCase.create({
      restaurantId: rid, ruleId: new mongoose.Types.ObjectId(), ruleName: 'Missed checklist', effect: 'penalty',
      staffId, proposedAmount: 100, windowEnd: '2026-09-03', firingKey: 'k1',
    });
    await applyCase(c._id, { actor: { kind: 'owner', name: 'Owner' } });

    const run = await compute();
    const res = await approve(run._id);
    assert.equal(lineFor(res.body.run).penaltyDeducted, 100);

    await assert.rejects(
      reverseCase(c._id, { actor: { kind: 'owner', name: 'Owner' }, reason: 'mistake' }),
      (err) => err.status === 409 || err.statusCode === 409,
    );
    const adj = await StaffAdjustment.findOne({ opsCaseId: c._id }).lean();
    assert.equal(adj.voided.isVoided, false);
    assert.equal(String(adj.payRunId), String(run._id));
  });
});
