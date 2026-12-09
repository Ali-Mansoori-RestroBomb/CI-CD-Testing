import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import PayRun, { PAY_RUN_STATUSES, PAY_RUN_PAYMENT_MODES, BLOCKER_REASONS } from './PayRun.js';

let mongo;
const rid = () => new mongoose.Types.ObjectId();
const base = (over = {}) => ({
  restaurantId: rid(), period: { year: 2026, month: 9 },
  rulesSnapshot: { latesPerDayCut: 3 }, ...over,
});

before(async () => {
  mongo = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongo.getUri());
  await PayRun.init(); // the unique index must exist before the test relies on it
});
after(async () => { await mongoose.disconnect(); await mongo.stop(); });
beforeEach(async () => { await PayRun.deleteMany({}); });

describe('PayRun', () => {
  test('a run starts as a draft', async () => {
    const doc = await PayRun.create(base());
    assert.equal(doc.status, 'draft');
    assert.equal(doc.paidAt, null);
    assert.equal(doc.expenseId, null);
    assert.equal(doc.approval.ledgerApplied, false);
  });

  test('one run per restaurant per month', async () => {
    const restaurantId = rid();
    await PayRun.create(base({ restaurantId }));
    await assert.rejects(
      () => PayRun.create(base({ restaurantId })),
      (err) => err.code === 11000,
    );
  });

  test('the same month for a DIFFERENT restaurant is fine', async () => {
    await PayRun.create(base());
    await PayRun.create(base());
    assert.equal(await PayRun.countDocuments(), 2);
  });

  test('month is 1-12 and year is a real year', async () => {
    await assert.rejects(() => PayRun.create(base({ period: { year: 2026, month: 13 } })));
    await assert.rejects(() => PayRun.create(base({ period: { year: 2026, month: 0 } })));
  });

  test('status, blocker reasons and payment modes are closed sets', async () => {
    assert.deepEqual(PAY_RUN_STATUSES, ['draft', 'approved', 'paid']);
    assert.deepEqual(PAY_RUN_PAYMENT_MODES, ['cash', 'upi', 'card', 'bank', 'credit']);
    assert.deepEqual(BLOCKER_REASONS, [
      'no_wage', 'no_attendance', 'partial_attendance', 'incomplete_attendance', 'missing_hours',
    ]);
    await assert.rejects(() => PayRun.create(base({ status: 'cancelled' })));
    await assert.rejects(() => PayRun.create(base({ blockers: [{ staffId: rid(), reason: 'vibes' }] })));
    await assert.rejects(() => PayRun.create(base({ paymentMode: 'payroll' })));
  });

  test('a line keeps its deduction rows, its consumed ledger ids and both recovery figures', async () => {
    const staffId = rid();
    const adjId = rid();
    const doc = await PayRun.create(base({
      lines: [{
        staffId, name: 'Ramesh', designation: 'Cook', wageBasis: 'monthly', wageAmount: 30000,
        dayCounts: { present: 26, absent: 2, lateDays: 6 },
        hoursWorked: 0, shiftCount: 0,
        earnings: { base: 30000, overtime: 0, incentives: 500 },
        deductions: [{ ruleKey: 'late_to_absence', label: '6 lates → 2 days', basis: { lates: 6, per: 3 }, days: 2, amount: 2000 }],
        grossBeforeRecovery: 26500,
        advanceRecovered: 1000, overRecoveryReturned: 0, netPay: 25500,
        adjustmentIds: [adjId],
        payable: true, blockers: [],
      }],
      totals: { gross: 30500, deductions: 2000, incentives: 500, advanceRecovered: 1000, netPay: 25500, headcount: 1 },
    }));
    const line = doc.lines[0];
    assert.equal(line.deductions[0].ruleKey, 'late_to_absence');
    assert.deepEqual(line.deductions[0].basis, { lates: 6, per: 3 });
    assert.equal(String(line.adjustmentIds[0]), String(adjId));
    // The two figures the spec warns must never be summed into each other.
    assert.equal(line.grossBeforeRecovery, 26500);
    assert.equal(doc.totals.gross, 30500);
  });
});
