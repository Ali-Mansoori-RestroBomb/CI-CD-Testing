// server/src/services/payrollRun.service.test.js
//
// The engine is already tested to death, purely. THIS file tests the part that
// cannot be pure: which rows the month is built from. Every bug that has been
// found in this feature so far lived here — a day that should not have counted,
// a window derived from the rows instead of the calendar, a balance read from
// the wrong side of an approval.
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import DailyAttendance from '../models/DailyAttendance.js';
import StaffAdjustment from '../models/StaffAdjustment.js';
import Restaurant from '../models/Restaurant.js';
import Staff from '../models/Staff.js';
import { recoveryFor, buildDraft } from './payrollRun.service.js';
import {
  PERIOD, utc, wipe, seedRestaurant, seedPerson, seedLockedDays, seedWholeMonth,
} from './__tests__/payrollFixtures.js';

let mongo, rid;
before(async () => {
  mongo = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongo.getUri());
});
after(async () => { await mongoose.disconnect(); await mongo.stop(); });
beforeEach(async () => { await wipe(); rid = await seedRestaurant(); });

const lineFor = (draft, staffId) => draft.lines.find((l) => String(l.staffId) === String(staffId));
const reasons = (draft) => draft.blockers.map((b) => b.reason);

describe('recoveryFor (pure)', () => {
  const rules = { advanceRecoveryMode: 'full', advanceRecoveryMaxPercent: 50 };

  test('full mode recovers everything outstanding, up to the pay itself', () => {
    assert.deepEqual(
      recoveryFor({ grossBeforeRecovery: 20000, advanceOutstanding: 5000, overRecovered: 0, rules }),
      { advanceRecovered: 5000, overRecoveryReturned: 0, netPay: 15000 },
    );
  });

  test('recovery never exceeds the pay, so net never goes below zero', () => {
    const out = recoveryFor({ grossBeforeRecovery: 3000, advanceOutstanding: 9000, overRecovered: 0, rules });
    assert.equal(out.advanceRecovered, 3000);
    assert.equal(out.netPay, 0);
  });

  test('capped_percent recovers at most its share of the pay', () => {
    const out = recoveryFor({
      grossBeforeRecovery: 20000, advanceOutstanding: 18000, overRecovered: 0,
      rules: { advanceRecoveryMode: 'capped_percent', advanceRecoveryMaxPercent: 50 },
    });
    assert.equal(out.advanceRecovered, 10000);
    assert.equal(out.netPay, 10000);
  });

  test('an over-recovery is added back and named, never netted away', () => {
    const out = recoveryFor({ grossBeforeRecovery: 20000, advanceOutstanding: 0, overRecovered: 750, rules });
    assert.equal(out.overRecoveryReturned, 750);
    assert.equal(out.netPay, 20750);
  });

  test('nothing owed, nothing owing', () => {
    const out = recoveryFor({ grossBeforeRecovery: 20000, advanceOutstanding: 0, overRecovered: 0, rules });
    assert.deepEqual(out, { advanceRecovered: 0, overRecoveryReturned: 0, netPay: 20000 });
  });
});

describe('buildDraft — the month', () => {
  test('a full month present on a monthly wage pays the whole wage', async () => {
    const { staffId } = await seedPerson(rid, 'Ramesh');
    await seedWholeMonth(rid, [staffId]);

    const draft = await buildDraft({ restaurantId: rid, period: PERIOD });
    const line = lineFor(draft, staffId);
    assert.equal(line.payable, true);
    assert.deepEqual(line.blockers, []);
    assert.equal(line.earnings.base, 30000);
    assert.equal(line.grossBeforeRecovery, 30000);
    assert.equal(line.netPay, 30000);
    assert.equal(line.name, 'Ramesh');
    assert.equal(line.designation, 'Cook');
    assert.equal(draft.totals.headcount, 1);
    assert.equal(draft.totals.gross, 30000);
    assert.equal(draft.totals.netPay, 30000);
    assert.equal(draft.totals.deductions, 0);
  });

  // The whole point of locking. A draft day is a register somebody is still
  // editing, and paying off it is paying off a number that can still change.
  test('a DRAFT day is not payroll input', async () => {
    const { staffId } = await seedPerson(rid, 'Ramesh');
    await seedWholeMonth(rid, [staffId]);
    await DailyAttendance.updateOne({ restaurantId: rid, date: utc(10) }, { $set: { status: 'draft' } });

    const draft = await buildDraft({ restaurantId: rid, period: PERIOD });
    assert.ok(reasons(draft).includes('partial_attendance'), 'a month missing a locked day is partial');
    assert.equal(lineFor(draft, staffId).payable, false);
  });

  // An empty register produces no deductions, so a monthly salary computes at
  // its FULL amount — a month nobody locked would pay everybody in full and
  // look entirely normal doing it.
  test('a month with no register at all is blocked, not quietly paid in full', async () => {
    const { staffId } = await seedPerson(rid, 'Ramesh');
    const draft = await buildDraft({ restaurantId: rid, period: PERIOD });
    assert.deepEqual(reasons(draft), ['no_attendance']);
    assert.equal(lineFor(draft, staffId).payable, false);
  });

  test('a mid-month joiner is pro-rated from the calendar, not from the rows', async () => {
    const { staffId } = await seedPerson(rid, 'Late', { joinedOn: utc(15) });
    const days = {};
    for (let d = 15; d <= 30; d += 1) days[d] = [{ staffId }];
    await seedLockedDays(rid, days);

    const draft = await buildDraft({ restaurantId: rid, period: PERIOD });
    const line = lineFor(draft, staffId);
    // 16 employed days of a 30-day month at 30000 -> 1000/day.
    assert.equal(line.earnings.base, 16000);
    assert.equal(line.payable, true, 'sixteen locked days out of sixteen employed is a complete month');
  });

  test('somebody who left before the month is not a line at all', async () => {
    const { staffId: gone } = await seedPerson(rid, 'Gone', { joinedOn: utc(1, 2025, 1), exitedOn: utc(30, 2026, 8) });
    const { staffId: here } = await seedPerson(rid, 'Here');
    await seedWholeMonth(rid, [here]);

    const draft = await buildDraft({ restaurantId: rid, period: PERIOD });
    assert.equal(draft.lines.length, 1);
    assert.equal(String(draft.lines[0].staffId), String(here));
    assert.equal(lineFor(draft, gone), undefined);
  });

  test('a person with no wage is surfaced, never priced at zero', async () => {
    const { staffId } = await seedPerson(rid, 'Unpriced', { wageBasis: undefined, wageAmount: undefined });
    await seedWholeMonth(rid, [staffId]);

    const draft = await buildDraft({ restaurantId: rid, period: PERIOD });
    const line = lineFor(draft, staffId);
    assert.equal(line.payable, false);
    assert.ok(line.blockers.some((b) => b.reason === 'no_wage'));
    assert.equal(line.grossBeforeRecovery, 0);
    assert.deepEqual(line.deductions, []);
  });

  test('a row project A flagged incomplete blocks the run and names its date', async () => {
    const { staffId } = await seedPerson(rid, 'Hourly', { wageBasis: 'hourly', wageAmount: 100 });
    await seedWholeMonth(rid, [staffId], { inTime: '09:00', outTime: '18:00' });
    await DailyAttendance.updateOne(
      { restaurantId: rid, date: utc(12) },
      { $set: { 'entries.0.incomplete': true } },
    );

    const draft = await buildDraft({ restaurantId: rid, period: PERIOD });
    const flagged = draft.blockers.find((b) => b.reason === 'incomplete_attendance');
    assert.ok(flagged, 'an incomplete row must reach the run as a blocker');
    assert.equal(new Date(flagged.date).toISOString().slice(0, 10), '2026-09-12');
    assert.equal(String(flagged.staffId), String(staffId));
  });
});

describe('buildDraft — deleted and deactivated staff', () => {
  // Removed before `remove` started stamping exitedOn: the employment has no
  // exit and the register rows just stop. That used to read as partial
  // attendance for ever — a blocker nobody could clear.
  test('removed before exits were stamped: paid to the last day worked, and blocks nothing', async () => {
    const { staffId: here } = await seedPerson(rid, 'Here');
    const { staffId: deleted } = await seedPerson(rid, 'Deleted');
    const days = {};
    for (let d = 1; d <= 30; d += 1) days[d] = d <= 10 ? [{ staffId: here }, { staffId: deleted }] : [{ staffId: here }];
    await seedLockedDays(rid, days);
    await Staff.deleteOne({ _id: deleted });

    const draft = await buildDraft({ restaurantId: rid, period: PERIOD });
    const line = lineFor(draft, deleted);
    assert.equal(line.payable, true);
    assert.equal(line.earnings.base, 10000, '10 of 30 days at 30000');
    assert.deepEqual(draft.blockers, []);
  });

  test('removed, with no register rows this month: not a line', async () => {
    const { staffId: here } = await seedPerson(rid, 'Here');
    const { staffId: deleted } = await seedPerson(rid, 'Deleted');
    await seedWholeMonth(rid, [here]);
    await Staff.deleteOne({ _id: deleted });

    const draft = await buildDraft({ restaurantId: rid, period: PERIOD });
    assert.equal(lineFor(draft, deleted), undefined);
    assert.deepEqual(draft.blockers, []);
  });

  test('a DEACTIVATED person is paid up to their deactivation day, and is not blocked by the days after', async () => {
    const { staffId } = await seedPerson(rid, 'Left');
    const { staffId: here } = await seedPerson(rid, 'Here');
    const days = {};
    for (let d = 1; d <= 30; d += 1) days[d] = d <= 12 ? [{ staffId }, { staffId: here }] : [{ staffId: here }];
    await seedLockedDays(rid, days);
    await Staff.updateOne({ _id: staffId }, {
      $set: { isActive: false, deactivatedAt: new Date('2026-09-12T15:00:00+05:30') },
    });

    const draft = await buildDraft({ restaurantId: rid, period: PERIOD });
    const line = lineFor(draft, staffId);
    assert.equal(line.payable, true, 'twelve locked days of twelve employed is complete');
    assert.equal(line.earnings.base, 12000, '12 of 30 days at 30000');
    assert.deepEqual(draft.blockers, []);
  });

  test("deactivated before that day's register opened: the last day worked is the day before", async () => {
    const { staffId } = await seedPerson(rid, 'Left');
    const { staffId: here } = await seedPerson(rid, 'Here');
    const days = {};
    for (let d = 1; d <= 30; d += 1) days[d] = d <= 11 ? [{ staffId }, { staffId: here }] : [{ staffId: here }];
    await seedLockedDays(rid, days);
    await Staff.updateOne({ _id: staffId }, {
      $set: { isActive: false, deactivatedAt: new Date('2026-09-12T07:00:00+05:30') },
    });

    const line = lineFor(await buildDraft({ restaurantId: rid, period: PERIOD }), staffId);
    assert.equal(line.payable, true);
    assert.equal(line.earnings.base, 11000);
  });

  test('deactivated before the month began is not a line at all', async () => {
    const { staffId } = await seedPerson(rid, 'Long gone', { joinedOn: utc(1, 2025, 1) });
    const { staffId: here } = await seedPerson(rid, 'Here');
    await seedWholeMonth(rid, [here]);
    await Staff.updateOne({ _id: staffId }, {
      $set: { isActive: false, deactivatedAt: new Date('2026-08-20T12:00:00+05:30') },
    });

    const draft = await buildDraft({ restaurantId: rid, period: PERIOD });
    assert.equal(lineFor(draft, staffId), undefined);
    assert.deepEqual(draft.blockers, []);
  });

  test('an earlier recorded exit date wins over a later deactivation', async () => {
    const { staffId } = await seedPerson(rid, 'Left', { exitedOn: utc(5) });
    const days = {};
    for (let d = 1; d <= 30; d += 1) days[d] = d <= 5 ? [{ staffId }] : [];
    await seedLockedDays(rid, days);
    await Staff.updateOne({ _id: staffId }, {
      $set: { isActive: false, deactivatedAt: new Date('2026-09-12T15:00:00+05:30') },
    });

    const line = lineFor(await buildDraft({ restaurantId: rid, period: PERIOD }), staffId);
    assert.equal(line.earnings.base, 5000);
    assert.equal(line.payable, true);
  });
});

describe('buildDraft — the C1 ledger', () => {
  test('an approved, unpaid incentive is added and its row id recorded', async () => {
    const { staffId } = await seedPerson(rid, 'Ramesh');
    await seedWholeMonth(rid, [staffId]);
    const inc = await StaffAdjustment.create({
      restaurantId: rid, staffId, kind: 'incentive', amount: 500, paymentMode: 'cash',
      approval: { status: 'approved' },
    });

    const draft = await buildDraft({ restaurantId: rid, period: PERIOD });
    const line = lineFor(draft, staffId);
    assert.equal(line.earnings.incentives, 500);
    assert.equal(line.grossBeforeRecovery, 30500);
    assert.ok(line.adjustmentIds.map(String).includes(String(inc._id)));
    // An incentive is earnings, so it belongs in the run-level gross the same
    // way it belongs in the line's — a totals figure that only ever summed
    // grossBeforeRecovery would still read 30500 here and hide nothing.
    assert.equal(draft.totals.incentives, 500);
    assert.equal(draft.totals.gross, 30500);
  });

  test('a PENDING incentive is a request and is not paid', async () => {
    const { staffId } = await seedPerson(rid, 'Ramesh');
    await seedWholeMonth(rid, [staffId]);
    await StaffAdjustment.create({
      restaurantId: rid, staffId, kind: 'incentive', amount: 500, paymentMode: 'cash',
      approval: { status: 'pending' },
    });
    assert.equal(lineFor(await buildDraft({ restaurantId: rid, period: PERIOD }), staffId).earnings.incentives, 0);
  });

  test('an incentive already paid is not paid again', async () => {
    const { staffId } = await seedPerson(rid, 'Ramesh');
    await seedWholeMonth(rid, [staffId]);
    await StaffAdjustment.create({
      restaurantId: rid, staffId, kind: 'incentive', amount: 500, paymentMode: 'cash',
      approval: { status: 'approved' }, paidAt: new Date(),
    });
    assert.equal(lineFor(await buildDraft({ restaurantId: rid, period: PERIOD }), staffId).earnings.incentives, 0);
  });

  test('an outstanding advance is previewed as a recovery and reduces net', async () => {
    const { staffId } = await seedPerson(rid, 'Ramesh');
    await seedWholeMonth(rid, [staffId]);
    await StaffAdjustment.create({
      restaurantId: rid, staffId, kind: 'advance', amount: 4000, paymentMode: 'cash',
      approval: { status: 'approved' },
    });

    const line = lineFor(await buildDraft({ restaurantId: rid, period: PERIOD }), staffId);
    assert.equal(line.advanceRecovered, 4000);
    assert.equal(line.netPay, 26000);
    assert.equal((await buildDraft({ restaurantId: rid, period: PERIOD })).totals.advanceRecovered, 4000);
  });

  test('capped_percent limits what one month can take back', async () => {
    await Restaurant.updateOne({ _id: rid }, {
      $set: { 'settings.payroll.advanceRecoveryMode': 'capped_percent', 'settings.payroll.advanceRecoveryMaxPercent': 25 },
    });
    const { staffId } = await seedPerson(rid, 'Ramesh');
    await seedWholeMonth(rid, [staffId]);
    await StaffAdjustment.create({
      restaurantId: rid, staffId, kind: 'advance', amount: 20000, paymentMode: 'cash',
      approval: { status: 'approved' },
    });

    const line = lineFor(await buildDraft({ restaurantId: rid, period: PERIOD }), staffId);
    assert.equal(line.advanceRecovered, 7500);
    assert.equal(line.netPay, 22500);
  });

  test('an over-recovery is returned as its own figure', async () => {
    const { staffId } = await seedPerson(rid, 'Ramesh');
    await seedWholeMonth(rid, [staffId]);
    // A voided advance with its repayment left standing — C1's documented
    // route to an over-recovery.
    await StaffAdjustment.create({
      restaurantId: rid, staffId, kind: 'advance', amount: 2000, paymentMode: 'cash',
      approval: { status: 'approved' }, voided: { isVoided: true, at: new Date(), reason: 'wrong person' },
    });
    await StaffAdjustment.create({
      restaurantId: rid, staffId, kind: 'repayment', amount: 800, paymentMode: 'cash',
      approval: { status: 'approved' },
    });

    const line = lineFor(await buildDraft({ restaurantId: rid, period: PERIOD }), staffId);
    assert.equal(line.overRecoveryReturned, 800);
    assert.equal(line.advanceRecovered, 0);
    assert.equal(line.netPay, 30800);
  });

  test("another restaurant's ledger and register are invisible", async () => {
    const other = await seedRestaurant();
    const { staffId } = await seedPerson(rid, 'Ramesh');
    const { staffId: theirs } = await seedPerson(other, 'Theirs');
    await seedWholeMonth(rid, [staffId]);
    await seedWholeMonth(other, [theirs]);
    await StaffAdjustment.create({
      restaurantId: other, staffId: theirs, kind: 'advance', amount: 9000, paymentMode: 'cash',
      approval: { status: 'approved' },
    });

    const draft = await buildDraft({ restaurantId: rid, period: PERIOD });
    assert.equal(draft.lines.length, 1);
    assert.equal(draft.totals.advanceRecovered, 0);
  });
});

describe('buildDraft — leave entitlement across the year', () => {
  test('paid leave taken earlier in the entitlement year is already spent', async () => {
    await Restaurant.updateOne({ _id: rid }, { $set: { 'settings.payroll.paidLeavePerYear': 2 } });
    const { staffId } = await seedPerson(rid, 'Ramesh');

    // Two paid leaves in August, inside the same financial year.
    await DailyAttendance.create({
      restaurantId: rid, date: utc(4, 2026, 8), status: 'locked',
      entries: [{ staffId, status: 'leave', leaveType: 'casual', leavePaid: null }],
    });
    await DailyAttendance.create({
      restaurantId: rid, date: utc(5, 2026, 8), status: 'locked',
      entries: [{ staffId, status: 'leave', leaveType: 'casual', leavePaid: null }],
    });
    // September: present all month except one leave day, which must now be unpaid.
    await seedWholeMonth(rid, [staffId]);
    await DailyAttendance.updateOne(
      { restaurantId: rid, date: utc(9) },
      { $set: { 'entries.0.status': 'leave', 'entries.0.leaveType': 'casual', 'entries.0.leavePaid': null } },
    );

    const draft = await buildDraft({ restaurantId: rid, period: PERIOD });
    const line = lineFor(draft, staffId);
    assert.equal(line.dayCounts.unpaidLeave, 1, 'the allowance was spent in August');
    assert.ok(line.deductions.some((d) => d.ruleKey === 'unpaid_leave'));
    // The trap the spec names by name: totals.gross is earnings BEFORE
    // deductions (the whole 30000 wage), never a sum of grossBeforeRecovery
    // (which is already net of the day this deduction took back). Asserting
    // all three together is what makes the two meanings visibly different
    // numbers in one block, so a loader that summed the wrong figure fails
    // here instead of passing silently.
    assert.equal(draft.totals.gross, 30000);
    assert.equal(draft.totals.deductions, 1000);
    assert.equal(line.grossBeforeRecovery, 29000);
  });

  test('leave from BEFORE the entitlement window does not count against it', async () => {
    await Restaurant.updateOne({ _id: rid }, { $set: { 'settings.payroll.paidLeavePerYear': 1 } });
    const { staffId } = await seedPerson(rid, 'Ramesh');
    // March 2026 is the PREVIOUS financial year (which ended 31 March 2026).
    await DailyAttendance.create({
      restaurantId: rid, date: utc(4, 2026, 3), status: 'locked',
      entries: [{ staffId, status: 'leave', leaveType: 'casual', leavePaid: null }],
    });
    await seedWholeMonth(rid, [staffId]);
    await DailyAttendance.updateOne(
      { restaurantId: rid, date: utc(9) },
      { $set: { 'entries.0.status': 'leave', 'entries.0.leaveType': 'casual', 'entries.0.leavePaid': null } },
    );

    const line = lineFor(await buildDraft({ restaurantId: rid, period: PERIOD }), staffId);
    assert.equal(line.dayCounts.paidLeave, 1, 'this financial year had its full allowance');
    assert.equal(line.dayCounts.unpaidLeave, 0);
  });

  test('a manager marking a leave UNPAID never consumes the allowance', async () => {
    await Restaurant.updateOne({ _id: rid }, { $set: { 'settings.payroll.paidLeavePerYear': 1 } });
    const { staffId } = await seedPerson(rid, 'Ramesh');
    await DailyAttendance.create({
      restaurantId: rid, date: utc(4, 2026, 8), status: 'locked',
      entries: [{ staffId, status: 'leave', leaveType: 'casual', leavePaid: false }],
    });
    await seedWholeMonth(rid, [staffId]);
    await DailyAttendance.updateOne(
      { restaurantId: rid, date: utc(9) },
      { $set: { 'entries.0.status': 'leave', 'entries.0.leaveType': 'casual', 'entries.0.leavePaid': null } },
    );

    const line = lineFor(await buildDraft({ restaurantId: rid, period: PERIOD }), staffId);
    assert.equal(line.dayCounts.paidLeave, 1, 'August was on the person, not on the allowance');
  });

  // A draft day is a register somebody is still editing, not payroll input —
  // the same rule the current month's own lock status enforces, extended to
  // whatever an EARLIER month's leave count is read from. A row still open in
  // August must not spend an allowance the manager could still edit away.
  test('a DRAFT register from an earlier month never consumes the allowance', async () => {
    await Restaurant.updateOne({ _id: rid }, { $set: { 'settings.payroll.paidLeavePerYear': 1 } });
    const { staffId } = await seedPerson(rid, 'Ramesh');
    await DailyAttendance.create({
      restaurantId: rid, date: utc(4, 2026, 8), status: 'draft',
      entries: [{ staffId, status: 'leave', leaveType: 'casual', leavePaid: null }],
    });
    await seedWholeMonth(rid, [staffId]);
    await DailyAttendance.updateOne(
      { restaurantId: rid, date: utc(9) },
      { $set: { 'entries.0.status': 'leave', 'entries.0.leaveType': 'casual', 'entries.0.leavePaid': null } },
    );

    const line = lineFor(await buildDraft({ restaurantId: rid, period: PERIOD }), staffId);
    assert.equal(line.dayCounts.paidLeave, 1, 'the still-open August register spent nothing');
    assert.equal(line.dayCounts.unpaidLeave, 0);
  });
});

describe('buildDraft — the snapshot', () => {
  test('the rules it computed under travel with it, resolved in full', async () => {
    await Restaurant.updateOne({ _id: rid }, { $set: { 'settings.payroll.latesPerDayCut': 4 } });
    const { staffId } = await seedPerson(rid, 'Ramesh');
    await seedWholeMonth(rid, [staffId]);

    const draft = await buildDraft({ restaurantId: rid, period: PERIOD });
    assert.equal(draft.rulesSnapshot.latesPerDayCut, 4);
    assert.equal(draft.rulesSnapshot.paidLeavePerYear, 12, 'unset knobs are snapshotted at their default');
  });
});
