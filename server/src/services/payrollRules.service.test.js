import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  PAYROLL_RULE_DEFAULTS,
  resolvePayrollRules,
  minutesOfDay,
  spanHours,
  classifyDays,
  summariseWork,
  computeBase,
  computeOvertime,
  computeDeductions,
  computePayLine,
  toPaise,
} from './payrollRules.service.js';

/** A day of the period. `d` is the day of month; the rest overrides. */
const day = (d, over = {}) => ({
  date: new Date(Date.UTC(2026, 8, d)), // September 2026
  status: 'present',
  leaveType: null,
  leavePaid: null,
  inTime: null,
  outTime: null,
  shiftCount: null,
  lateMinutes: null,
  incomplete: false,
  ...over,
});

const employment = (over = {}) => ({
  wageBasis: 'monthly',
  wageAmount: 30000,
  dutyStart: '09:00',
  dutyEnd: '18:00',
  joinedOn: null,
  exitedOn: null,
  ...over,
});

/** September 2026 has 30 days. */
const PERIOD = { year: 2026, month: 9, daysInMonth: 30 };

describe('resolvePayrollRules', () => {
  test('an empty config is every default', () => {
    assert.deepEqual(resolvePayrollRules({}), PAYROLL_RULE_DEFAULTS);
    assert.deepEqual(resolvePayrollRules(undefined), PAYROLL_RULE_DEFAULTS);
  });

  test('a partial config keeps the defaults it does not mention', () => {
    const rules = resolvePayrollRules({ lateGraceMinutes: 0 });
    assert.equal(rules.lateGraceMinutes, 0, 'an explicit zero is a value, not a missing key');
    assert.equal(rules.latesPerDayCut, PAYROLL_RULE_DEFAULTS.latesPerDayCut);
  });

  // A rule read off a restaurant document is data, and data can be wrong. A
  // NaN multiplier silently poisons every figure downstream, the same way a
  // non-finite amount poisons a ledger total.
  test('a non-finite number is refused, not coerced', () => {
    assert.throws(() => resolvePayrollRules({ overtimeMultiplier: NaN }), /overtimeMultiplier/);
    assert.throws(() => resolvePayrollRules({ paidLeavePerYear: 'twelve' }), /paidLeavePerYear/);
  });

  test('an unknown enum value is refused', () => {
    assert.throws(() => resolvePayrollRules({ monthlyDaysBasis: 'lunar' }), /monthlyDaysBasis/);
    assert.throws(() => resolvePayrollRules({ absenceDeduction: 'maybe' }), /absenceDeduction/);
  });

  test('a negative count is refused', () => {
    assert.throws(() => resolvePayrollRules({ lateGraceMinutes: -1 }), /lateGraceMinutes/);
  });
});

describe('minutesOfDay', () => {
  test('parses HH:mm', () => {
    assert.equal(minutesOfDay('00:00'), 0);
    assert.equal(minutesOfDay('09:30'), 570);
    assert.equal(minutesOfDay('23:59'), 1439);
  });

  test('anything unusable is null, never zero', () => {
    for (const bad of [null, undefined, '', 'nine', '25:00', '09:61', '9:00']) {
      assert.equal(minutesOfDay(bad), null, `${bad} must not parse`);
    }
  });
});

describe('spanHours', () => {
  test('a same-day span', () => {
    assert.equal(spanHours('09:00', '18:00'), 9);
    assert.equal(spanHours('09:15', '17:45'), 8.5);
  });

  // A restaurant closing at 00:30 is the normal case here.
  test('a span crossing midnight gains 24 hours', () => {
    assert.equal(spanHours('18:00', '00:30'), 6.5);
    assert.equal(spanHours('22:00', '02:00'), 4);
  });

  test('an unusable end or start is 0, so it can never invent hours', () => {
    assert.equal(spanHours('09:00', null), 0);
    assert.equal(spanHours(null, '18:00'), 0);
  });

  test('identical times are a full 24 hours, not zero', () => {
    assert.equal(spanHours('09:00', '09:00'), 24);
  });
});

const classify = (days, over = {}) => classifyDays({
  employment: over.employment ?? employment(),
  days,
  rules: resolvePayrollRules(over.rules ?? {}),
  paidLeaveAlreadyTaken: over.paidLeaveAlreadyTaken ?? 0,
});

describe('classifyDays — statuses', () => {
  test('a present day is a whole paid day', () => {
    const { dayCounts } = classify([day(1), day(2)]);
    assert.equal(dayCounts.present, 2);
    assert.equal(dayCounts.paidDays, 2);
    assert.equal(dayCounts.unpaidDays, 0);
  });

  test('an absent day is unpaid, and counted', () => {
    const { dayCounts } = classify([day(1, { status: 'absent' })]);
    assert.equal(dayCounts.absent, 1);
    assert.equal(dayCounts.unpaidDays, 1);
    assert.equal(dayCounts.paidDays, 0);
  });

  test("absenceDeduction 'none' pays the absence instead", () => {
    const { dayCounts } = classify([day(1, { status: 'absent' })], {
      rules: { absenceDeduction: 'none' },
    });
    assert.equal(dayCounts.absent, 1, 'still counted -- the payslip says it happened');
    assert.equal(dayCounts.unpaidDays, 0, 'but it costs nothing');
  });

  // absenceDeduction protects a fixed MONTHLY salary from losing money for
  // the day. It does not reach daily/per_shift/hourly bases: there is no
  // salary there to protect, so the flag cannot make the day land in
  // neither paidDays nor unpaidDays -- it must still count as unpaid.
  test("absenceDeduction 'none' does not reach non-monthly bases", () => {
    const { dayCounts } = classify([day(1, { status: 'absent' })], {
      employment: employment({ wageBasis: 'daily' }),
      rules: { absenceDeduction: 'none' },
    });
    assert.equal(dayCounts.paidDays, 0);
    assert.equal(dayCounts.unpaidDays, 1, 'earned nothing that day either way');
  });

  test('a marked half day is half paid', () => {
    const { dayCounts } = classify([day(1, { status: 'half_day' })]);
    assert.equal(dayCounts.halfDay, 1);
    assert.equal(dayCounts.paidDays, 0.5);
    assert.equal(dayCounts.unpaidDays, 0.5);
  });

  // The asymmetry is what the wage bases MEAN, not a special case.
  test('a weekly off is paid on monthly and unpaid on the rest', () => {
    const off = [day(1, { status: 'week_off' })];
    assert.equal(classify(off).dayCounts.paidDays, 1);
    for (const basis of ['daily', 'per_shift', 'hourly']) {
      const { dayCounts } = classify(off, { employment: employment({ wageBasis: basis }) });
      assert.equal(dayCounts.paidDays, 0, `${basis} is paid for work, not for a day off`);
      assert.equal(dayCounts.unpaidDays, 0, 'and it is not a shortfall either');
    }
  });
});

describe('classifyDays — half day by hours', () => {
  test('a short day with both times recorded becomes a half day', () => {
    const { dayCounts } = classify([day(1, { inTime: '09:00', outTime: '12:00' })], {
      employment: employment({ wageBasis: 'hourly', wageAmount: 100 }),
    });
    assert.equal(dayCounts.halfDay, 1, '3 hours is under the 4 hour threshold');
    assert.equal(dayCounts.present, 0);
  });

  // Without this guard every monthly employee's every day falls under the
  // threshold and their salary halves. Project A collects an out-time only for
  // hourly and per-shift staff.
  test('a present day with no out-time is a FULL day, whatever the threshold', () => {
    const { dayCounts } = classify([day(1, { inTime: '09:00', outTime: null })]);
    assert.equal(dayCounts.present, 1);
    assert.equal(dayCounts.halfDay, 0);
    assert.equal(dayCounts.paidDays, 1);
  });

  test('a long day stays a full day', () => {
    const { dayCounts } = classify([day(1, { inTime: '09:00', outTime: '18:00' })]);
    assert.equal(dayCounts.present, 1);
    assert.equal(dayCounts.halfDay, 0);
  });
});

describe('classifyDays — leave', () => {
  test('leave within entitlement is paid', () => {
    const { dayCounts, classified } = classify([day(1, { status: 'leave', leaveType: 'casual' })]);
    assert.equal(dayCounts.paidLeave, 1);
    assert.equal(dayCounts.unpaidLeave, 0);
    assert.equal(classified[0].leaveDecision, 'entitled');
  });

  test('leave beyond the yearly allowance is unpaid', () => {
    const { dayCounts, classified } = classify([day(1, { status: 'leave' })], {
      paidLeaveAlreadyTaken: 12,
    });
    assert.equal(dayCounts.unpaidLeave, 1);
    assert.equal(dayCounts.unpaidDays, 1);
    assert.equal(classified[0].leaveDecision, 'exhausted');
  });

  test('the allowance is consumed in date order within the period', () => {
    const { classified } = classify(
      [day(3, { status: 'leave' }), day(1, { status: 'leave' }), day(2, { status: 'leave' })],
      { paidLeaveAlreadyTaken: 10 }
    );
    const byDay = new Map(classified.map((c) => [c.date.getUTCDate(), c.leaveDecision]));
    assert.equal(byDay.get(1), 'entitled', 'the 1st gets the 11th leave');
    assert.equal(byDay.get(2), 'entitled', 'the 2nd gets the 12th');
    assert.equal(byDay.get(3), 'exhausted', 'the 3rd is the 13th and is unpaid');
  });

  // Project A: `leavePaid: null` means "C's rules decide"; a set value is a
  // manager saying "this one's on me". It is honoured, never recomputed.
  test('a manager marking leave paid is honoured past the allowance', () => {
    const { dayCounts, classified } = classify([day(1, { status: 'leave', leavePaid: true })], {
      paidLeaveAlreadyTaken: 99,
    });
    assert.equal(dayCounts.paidLeave, 1);
    assert.equal(classified[0].leaveDecision, 'override_paid');
  });

  test('a manager marking leave unpaid is honoured inside the allowance', () => {
    const { dayCounts, classified } = classify([day(1, { status: 'leave', leavePaid: false })]);
    assert.equal(dayCounts.unpaidLeave, 1);
    assert.equal(classified[0].leaveDecision, 'override_unpaid');
  });

  // Otherwise the allowance is bypassed by ticking every leave paid.
  test('a paid override still consumes the allowance', () => {
    const { classified } = classify(
      [day(1, { status: 'leave', leavePaid: true }), day(2, { status: 'leave' })],
      { paidLeaveAlreadyTaken: 11 }
    );
    const byDay = new Map(classified.map((c) => [c.date.getUTCDate(), c.leaveDecision]));
    assert.equal(byDay.get(1), 'override_paid');
    assert.equal(byDay.get(2), 'exhausted', 'the override took the 12th');
  });

  test('paid leave earns nothing on per_shift and hourly', () => {
    for (const basis of ['per_shift', 'hourly']) {
      const { dayCounts } = classify([day(1, { status: 'leave' })], {
        employment: employment({ wageBasis: basis }),
      });
      assert.equal(dayCounts.paidDays, 0, `${basis} pays for work done`);
    }
    assert.equal(classify([day(1, { status: 'leave' })], {
      employment: employment({ wageBasis: 'daily' }),
    }).dayCounts.paidDays, 1, 'daily does earn for a paid leave day');
  });
});

describe('classifyDays — lateness', () => {
  test('lateness past the grace period counts', () => {
    const { dayCounts } = classify([
      day(1, { lateMinutes: 5 }),
      day(2, { lateMinutes: 10 }),
      day(3, { lateMinutes: 11 }),
    ]);
    assert.equal(dayCounts.lateDays, 1, 'only strictly past the 10 minute grace');
  });

  test('a null lateMinutes is not lateness', () => {
    assert.equal(classify([day(1, { lateMinutes: null })]).dayCounts.lateDays, 0);
  });

  test('a day not worked cannot be late', () => {
    const { dayCounts } = classify([
      day(1, { status: 'absent', lateMinutes: 90 }),
      day(2, { status: 'week_off', lateMinutes: 90 }),
      day(3, { status: 'leave', lateMinutes: 90 }),
    ]);
    assert.equal(dayCounts.lateDays, 0);
  });
});

describe('classifyDays — the employment window', () => {
  // Not absence. Outside employment entirely.
  test('days before joining are excluded from every count', () => {
    const { dayCounts } = classify(
      [day(1, { status: 'absent' }), day(20)],
      { employment: employment({ joinedOn: new Date(Date.UTC(2026, 8, 15)) }) }
    );
    assert.equal(dayCounts.outsideEmployment, 1);
    assert.equal(dayCounts.absent, 0, 'the 1st is not an absence, it is before the job');
    assert.equal(dayCounts.present, 1);
  });

  test('the joining day itself is inside employment', () => {
    const { dayCounts } = classify([day(15)], {
      employment: employment({ joinedOn: new Date(Date.UTC(2026, 8, 15)) }),
    });
    assert.equal(dayCounts.outsideEmployment, 0);
    assert.equal(dayCounts.present, 1);
  });

  test('days after exit are excluded, and the exit day is included', () => {
    const { dayCounts } = classify([day(10), day(11)], {
      employment: employment({ exitedOn: new Date(Date.UTC(2026, 8, 10)) }),
    });
    assert.equal(dayCounts.present, 1);
    assert.equal(dayCounts.outsideEmployment, 1);
  });
});

describe('classifyDays — blockers', () => {
  test('an incomplete row is a blocker naming its date', () => {
    const { blockers } = classify([day(7, { incomplete: true })]);
    assert.equal(blockers.length, 1);
    assert.equal(blockers[0].reason, 'incomplete_attendance');
    assert.equal(blockers[0].date.getUTCDate(), 7);
  });

  test('a clean month has no blockers', () => {
    assert.deepEqual(classify([day(1), day(2)]).blockers, []);
  });
});

const work = (days, over = {}) => {
  const emp = over.employment ?? employment({ wageBasis: 'hourly', wageAmount: 100 });
  const { classified } = classifyDays({
    employment: emp, days, rules: resolvePayrollRules({}), paidLeaveAlreadyTaken: 0,
  });
  return summariseWork({ employment: emp, days, classified });
};

describe('summariseWork — hours', () => {
  test('hours come from in and out times', () => {
    const w = work([day(1, { inTime: '09:00', outTime: '18:00' })]);
    assert.equal(w.hoursWorked, 9);
  });

  test('a shift crossing midnight is not negative', () => {
    const w = work([day(1, { inTime: '18:00', outTime: '02:00' })]);
    assert.equal(w.hoursWorked, 8);
  });

  test('hours accumulate across the period', () => {
    const w = work([
      day(1, { inTime: '09:00', outTime: '18:00' }),
      day(2, { inTime: '09:00', outTime: '13:30' }),
    ]);
    assert.equal(w.hoursWorked, 13.5);
  });

  test('a day outside employment contributes no hours', () => {
    const w = work([day(1, { inTime: '09:00', outTime: '18:00' })], {
      employment: employment({ wageBasis: 'hourly', wageAmount: 100, joinedOn: new Date(Date.UTC(2026, 8, 5)) }),
    });
    assert.equal(w.hoursWorked, 0);
  });
});

describe('summariseWork — overtime hours', () => {
  test('hours past the duty span are overtime', () => {
    // Duty 09:00-18:00 is 9 scheduled hours; 11 worked leaves 2 over.
    const w = work([day(1, { inTime: '09:00', outTime: '20:00' })]);
    assert.equal(w.hoursWorked, 11);
    assert.equal(w.overtimeHours, 2);
  });

  test('a short day produces no negative overtime', () => {
    const w = work([day(1, { inTime: '09:00', outTime: '14:00' })]);
    assert.equal(w.overtimeHours, 0);
  });

  test('overtime is measured per day, not against a monthly total', () => {
    const w = work([
      day(1, { inTime: '09:00', outTime: '20:00' }), // +2
      day(2, { inTime: '09:00', outTime: '14:00' }), // -4, must not cancel it
    ]);
    assert.equal(w.overtimeHours, 2);
  });
});

describe('summariseWork — shifts', () => {
  test('shift counts add up', () => {
    const w = work([day(1, { shiftCount: 1 }), day(2, { shiftCount: 2 })], {
      employment: employment({ wageBasis: 'per_shift', wageAmount: 400 }),
    });
    assert.equal(w.shiftCount, 3);
  });

  test('a present per-shift day with no shiftCount is one shift, not zero', () => {
    const w = work([day(1, { shiftCount: null })], {
      employment: employment({ wageBasis: 'per_shift', wageAmount: 400 }),
    });
    assert.equal(w.shiftCount, 1, 'they turned up; the register just did not say how many');
  });
});

describe('summariseWork — blockers', () => {
  test('an hourly worker present with no out-time is a blocker', () => {
    const w = work([day(9, { inTime: '09:00', outTime: null })]);
    assert.equal(w.blockers.length, 1);
    assert.equal(w.blockers[0].reason, 'missing_hours');
    assert.equal(w.blockers[0].date.getUTCDate(), 9);
  });

  // Guessing the hours is inventing the number the system exists to stop
  // people inventing.
  test('a monthly worker with no out-time is NOT a blocker', () => {
    const w = work([day(1, { inTime: '09:00', outTime: null })], { employment: employment() });
    assert.deepEqual(w.blockers, []);
  });

  test('an absent hourly day raises nothing', () => {
    const w = work([day(1, { status: 'absent' })]);
    assert.deepEqual(w.blockers, []);
  });
});

const base = (over = {}) => computeBase({
  employment: over.employment ?? employment(),
  dayCounts: { present: 0, halfDay: 0, weekOff: 0, paidLeave: 0, unpaidLeave: 0,
    absent: 0, lateDays: 0, outsideEmployment: 0, paidDays: 0, unpaidDays: 0, ...over.dayCounts },
  work: { hoursWorked: 0, overtimeHours: 0, shiftCount: 0, ...over.work },
  rules: resolvePayrollRules(over.rules ?? {}),
  period: PERIOD,
});

describe('computeBase — monthly', () => {
  // The full salary is the starting point; shortfalls become deduction LINES
  // in Task 6, so that a payslip can name each one.
  test('a full month is the whole wage', () => {
    assert.equal(base({ dayCounts: { present: 30, paidDays: 30 } }).base, 30000);
  });

  test('the day rate divides by the calendar length by default', () => {
    assert.equal(base().dayRate, 1000, '30000 over 30 days in September');
  });

  test("monthlyDaysBasis 'fixed_30' pins the divisor", () => {
    const b = computeBase({
      employment: employment(),
      dayCounts: { present: 31, paidDays: 31, unpaidDays: 0, outsideEmployment: 0 },
      work: { hoursWorked: 0, overtimeHours: 0, shiftCount: 0 },
      rules: resolvePayrollRules({ monthlyDaysBasis: 'fixed_30' }),
      period: { year: 2026, month: 10, daysInMonth: 31 },
    });
    assert.equal(b.dayRate, 1000, 'not 30000/31');
  });

  test('joining mid-month pro-rates the salary', () => {
    // Employed 16 of 30 days (15th to 30th inclusive).
    const b = base({
      employment: employment({ joinedOn: new Date(Date.UTC(2026, 8, 15)) }),
      dayCounts: { present: 16, paidDays: 16, outsideEmployment: 14 },
    });
    assert.equal(b.employedDays, 16);
    assert.equal(b.base, 16000);
  });

  // A full month must pay the EXACT wage, even when the calendar length does
  // not divide it evenly. `dayRate` here is toPaise(30000 / 31) = 967.74, and
  // 967.74 * 31 = 29999.94 -- a few paise short. computeBase special-cases full
  // employment (`employedDays >= daysInMonth`) to return `wage` directly and
  // skip that drift; this pins the guarantee so the special case cannot be
  // refactored away without a test noticing the shortfall.
  test('a full month pays the exact wage even when the divisor is not exact', () => {
    const b = computeBase({
      employment: employment(),
      dayCounts: { present: 31, paidDays: 31, unpaidDays: 0, outsideEmployment: 0 },
      work: { hoursWorked: 0, overtimeHours: 0, shiftCount: 0 },
      rules: resolvePayrollRules({}),
      period: { year: 2026, month: 10, daysInMonth: 31 },
    });
    assert.equal(b.base, 30000, 'not 29999.94');
  });
});

describe('computeBase — daily', () => {
  test('paid days times the day wage', () => {
    const b = base({
      employment: employment({ wageBasis: 'daily', wageAmount: 700 }),
      dayCounts: { present: 24, paidLeave: 1, paidDays: 25 },
    });
    assert.equal(b.base, 17500);
  });

  test('a half day earns half', () => {
    const b = base({
      employment: employment({ wageBasis: 'daily', wageAmount: 700 }),
      dayCounts: { halfDay: 1, paidDays: 0.5 },
    });
    assert.equal(b.base, 350);
  });
});

describe('computeBase — per_shift', () => {
  test('shifts times the shift wage', () => {
    const b = base({
      employment: employment({ wageBasis: 'per_shift', wageAmount: 450 }),
      work: { shiftCount: 22 },
    });
    assert.equal(b.base, 9900);
  });
});

describe('computeBase — hourly', () => {
  // Overtime is paid separately at a multiplier in Task 5; paying the overtime
  // hours here as well would pay them twice.
  test('scheduled hours only, with overtime hours excluded', () => {
    const b = base({
      employment: employment({ wageBasis: 'hourly', wageAmount: 120 }),
      work: { hoursWorked: 100, overtimeHours: 10 },
    });
    assert.equal(b.base, 10800, '90 ordinary hours at 120');
  });
});

describe('computeBase — no wage', () => {
  test('a missing wage produces zero and never guesses', () => {
    for (const emp of [employment({ wageAmount: undefined }), employment({ wageBasis: undefined })]) {
      assert.equal(base({ employment: emp, dayCounts: { present: 30, paidDays: 30 } }).base, 0);
    }
  });
});

const ot = (over = {}) => computeOvertime({
  employment: over.employment ?? employment({ wageBasis: 'hourly', wageAmount: 100 }),
  work: { hoursWorked: 0, overtimeHours: 0, shiftCount: 0, ...over.work },
  rules: resolvePayrollRules(over.rules ?? {}),
});

describe('computeOvertime', () => {
  test('hourly overtime pays at the multiplier', () => {
    assert.equal(ot({ work: { overtimeHours: 10 } }), 1500, '10h at 100 x 1.5');
  });

  test('a multiplier of 1 pays the flat rate', () => {
    assert.equal(ot({ work: { overtimeHours: 10 }, rules: { overtimeMultiplier: 1 } }), 1000);
  });

  test('a multiplier of 0 turns overtime off', () => {
    assert.equal(ot({ work: { overtimeHours: 10 }, rules: { overtimeMultiplier: 0 } }), 0);
  });

  // Per-shift already earns by shiftCount, so a multiplier on top would pay
  // the extra shift twice. Monthly and daily earn none at all.
  test('no other wage basis earns overtime', () => {
    for (const basis of ['monthly', 'daily', 'per_shift']) {
      const amount = ot({
        employment: employment({ wageBasis: basis, wageAmount: 100 }),
        work: { overtimeHours: 10 },
      });
      assert.equal(amount, 0, `${basis} must not earn overtime here`);
    }
  });

  test('a missing wage earns no overtime rather than NaN', () => {
    assert.equal(ot({
      employment: employment({ wageBasis: 'hourly', wageAmount: undefined }),
      work: { overtimeHours: 10 },
    }), 0);
  });
});

const deduct = (dayCounts, over = {}) => computeDeductions({
  employment: over.employment ?? employment(),
  dayCounts: { present: 0, halfDay: 0, weekOff: 0, paidLeave: 0, unpaidLeave: 0,
    absent: 0, lateDays: 0, outsideEmployment: 0, paidDays: 0, unpaidDays: 0, ...dayCounts },
  dayRate: over.dayRate ?? 1000,
  rules: resolvePayrollRules(over.rules ?? {}),
});

const keys = (lines) => lines.map((l) => l.ruleKey);
const find = (lines, key) => lines.find((l) => l.ruleKey === key);

describe('computeDeductions — monthly', () => {
  test('absences are their own line', () => {
    const lines = deduct({ absent: 3 });
    assert.equal(find(lines, 'absent_days').days, 3);
    assert.equal(find(lines, 'absent_days').amount, 3000);
  });

  test("no absence line when absenceDeduction is 'none'", () => {
    assert.equal(find(deduct({ absent: 3 }, { rules: { absenceDeduction: 'none' } }), 'absent_days'), undefined);
  });

  test('unpaid leave is a separate line from absence', () => {
    const lines = deduct({ absent: 1, unpaidLeave: 2 });
    assert.deepEqual(keys(lines).sort(), ['absent_days', 'unpaid_leave']);
    assert.equal(find(lines, 'unpaid_leave').amount, 2000);
  });

  test('half days deduct half a day each', () => {
    const lines = deduct({ halfDay: 3 });
    assert.equal(find(lines, 'half_day').days, 1.5);
    assert.equal(find(lines, 'half_day').amount, 1500);
  });

  test('a clean month has no lines at all', () => {
    assert.deepEqual(deduct({ present: 30, paidDays: 30 }), []);
  });
});

describe('computeDeductions — late to absence', () => {
  test('three lates become one day cut', () => {
    const line = find(deduct({ lateDays: 3 }), 'late_to_absence');
    assert.equal(line.days, 1);
    assert.equal(line.amount, 1000);
    assert.deepEqual(line.basis, { lates: 3, per: 3 });
  });

  test('seven lates become two days, and the remainder is discarded', () => {
    const line = find(deduct({ lateDays: 7 }), 'late_to_absence');
    assert.equal(line.days, 2, 'floor(7/3) -- the odd one does not carry to next month');
  });

  test('fewer lates than the threshold cost nothing', () => {
    assert.equal(find(deduct({ lateDays: 2 }), 'late_to_absence'), undefined);
  });

  test('latesPerDayCut of 0 disables the rule entirely', () => {
    assert.equal(find(deduct({ lateDays: 30 }, { rules: { latesPerDayCut: 0 } }), 'late_to_absence'), undefined);
  });

  test('the label names the arithmetic', () => {
    assert.equal(find(deduct({ lateDays: 6 }), 'late_to_absence').label, '6 lates → 2 days');
  });
});

describe('computeDeductions — the other wage bases', () => {
  // They never earned for those days, so deducting would charge them twice.
  test('daily, per_shift and hourly get no absence or leave lines', () => {
    for (const basis of ['daily', 'per_shift', 'hourly']) {
      const lines = deduct({ absent: 5, unpaidLeave: 2, halfDay: 3 }, {
        employment: employment({ wageBasis: basis, wageAmount: 700 }),
        dayRate: 700,
      });
      assert.deepEqual(lines, [], basis);
    }
  });

  // But lateness takes back pay that WAS earned, so it is a line everywhere.
  test('lateness still cuts a daily wage', () => {
    const lines = deduct({ lateDays: 3 }, {
      employment: employment({ wageBasis: 'daily', wageAmount: 700 }), dayRate: 700,
    });
    assert.equal(find(lines, 'late_to_absence').amount, 700);
  });

  test('a per-shift worker is cut at the shift rate', () => {
    const lines = deduct({ lateDays: 3 }, {
      employment: employment({ wageBasis: 'per_shift', wageAmount: 450 }), dayRate: 0,
    });
    assert.equal(find(lines, 'late_to_absence').amount, 450);
  });

  test('an hourly worker is cut at a scheduled day of hours', () => {
    // Duty 09:00-18:00 is 9 hours, at 120 = 1080 for the day.
    const lines = deduct({ lateDays: 3 }, {
      employment: employment({ wageBasis: 'hourly', wageAmount: 120 }), dayRate: 0,
    });
    assert.equal(find(lines, 'late_to_absence').amount, 1080);
  });
});

const line = (over = {}) => computePayLine({
  employment: over.employment ?? employment(),
  days: over.days ?? [],
  rules: over.rules ?? {},
  period: over.period ?? PERIOD,
  paidLeaveAlreadyTaken: over.paidLeaveAlreadyTaken ?? 0,
  incentiveTotal: over.incentiveTotal ?? 0,
});

const monthOf = (make) => Array.from({ length: 30 }, (_, i) => make(i + 1));

describe('computePayLine — a worked example', () => {
  // ₹30,000 monthly, September. 24 present, 4 weekly offs, 1 absence,
  // 1 unpaid leave (allowance already spent), 6 of the present days late.
  const days = [
    ...Array.from({ length: 24 }, (_, i) => day(i + 1, { lateMinutes: i < 6 ? 30 : 0 })),
    day(25, { status: 'week_off' }), day(26, { status: 'week_off' }),
    day(27, { status: 'week_off' }), day(28, { status: 'week_off' }),
    day(29, { status: 'absent' }),
    day(30, { status: 'leave' }),
  ];

  test('every figure, and they add up', () => {
    const out = line({ days, paidLeaveAlreadyTaken: 12 });
    assert.equal(out.payable, true);
    assert.equal(out.earnings.base, 30000);
    assert.equal(out.dayCounts.lateDays, 6);

    const amounts = Object.fromEntries(out.deductions.map((d) => [d.ruleKey, d.amount]));
    assert.deepEqual(amounts, {
      absent_days: 1000,
      unpaid_leave: 1000,
      late_to_absence: 2000, // 6 lates / 3 = 2 days
    });
    assert.equal(out.gross, 26000, '30000 - 1000 - 1000 - 2000');
  });

  test('an incentive is added after deductions', () => {
    assert.equal(line({ days, paidLeaveAlreadyTaken: 12, incentiveTotal: 1500 }).gross, 27500);
  });
});

describe('computePayLine — payability', () => {
  test('no wage is not payable, and says why', () => {
    const out = line({
      employment: employment({ wageBasis: undefined, wageAmount: undefined }),
      days: monthOf((d) => day(d)),
    });
    assert.equal(out.payable, false);
    assert.equal(out.blockers[0].reason, 'no_wage');
    assert.equal(out.gross, 0, 'never a zero-rupee payslip for a month of work');
  });

  test('an incomplete attendance row blocks, but the figures still compute', () => {
    const out = line({ days: [day(1), day(2, { incomplete: true })] });
    assert.equal(out.payable, false);
    assert.equal(out.blockers[0].reason, 'incomplete_attendance');
    assert.ok(out.earnings.base > 0, 'a draft still shows a preview');
  });

  test('blockers from the work summary reach the caller too', () => {
    const out = line({
      employment: employment({ wageBasis: 'hourly', wageAmount: 100 }),
      days: [day(1, { inTime: '09:00', outTime: null })],
    });
    assert.equal(out.payable, false);
    assert.ok(out.blockers.some((b) => b.reason === 'missing_hours'));
  });

  test('a clean month is payable', () => {
    assert.equal(line({ days: monthOf((d) => day(d)) }).payable, true);
  });
});

describe('computePayLine — gross', () => {
  // A debt belongs in the C1 ledger as a row a person decided on, never as a
  // negative payslip.
  test('gross never goes below zero', () => {
    // fixed_30 in a 31-day month is where deductions genuinely overshoot:
    // 31 absences at wage/30 each is more than the whole wage.
    const out = computePayLine({
      employment: employment({ wageAmount: 3000 }),
      days: Array.from({ length: 31 }, (_, i) => ({
        ...day(1, { status: 'absent' }),
        date: new Date(Date.UTC(2026, 9, i + 1)),
      })),
      rules: { monthlyDaysBasis: 'fixed_30' },
      period: { year: 2026, month: 10, daysInMonth: 31 },
      paidLeaveAlreadyTaken: 0,
      incentiveTotal: 0,
    });
    assert.equal(out.deductions[0].amount, 3100, 'the deduction really does exceed the wage');
    assert.equal(out.gross, 0, 'and the result is zero, not a debt');
  });

  test('gross is rounded to paise', () => {
    const out = line({
      employment: employment({ wageBasis: 'hourly', wageAmount: 33.333 }),
      days: [day(1, { inTime: '09:00', outTime: '12:00' })],
    });
    assert.equal(out.gross, toPaise(out.gross));
  });

  // Not zero -- the FULL salary, because nothing was deducted from it. Which
  // is exactly why it must not be payable: a month whose attendance never got
  // locked would otherwise pay everybody in full, silently.
  test('a month with no attendance at all is blocked, not quietly paid', () => {
    const out = line({ days: [] });
    assert.equal(out.gross, 30000, 'the preview is the undeducted salary');
    assert.equal(out.payable, false);
    assert.deepEqual(out.blockers, [{ date: null, reason: 'no_attendance' }]);
  });
});

// A per-shift worker sent home at midday. `worked` includes half_day and the
// register's default shiftCount is null, so a whole shift used to be counted.
describe('summariseWork — a half day is half a shift', () => {
  test('a per-shift half day counts half a shift', () => {
    const w = work([day(1, { status: 'half_day' })], {
      employment: employment({ wageBasis: 'per_shift', wageAmount: 400 }),
    });
    assert.equal(w.shiftCount, 0.5);
  });

  test('and it earns half a shift wage, not a whole one', () => {
    const out = line({
      employment: employment({ wageBasis: 'per_shift', wageAmount: 400 }),
      days: [day(1, { status: 'half_day' })],
    });
    assert.equal(out.earnings.base, 200);
  });

  test('a full present day is still a whole shift', () => {
    const w = work([day(1, { status: 'present' })], {
      employment: employment({ wageBasis: 'per_shift', wageAmount: 400 }),
    });
    assert.equal(w.shiftCount, 1);
  });
});

describe('computePayLine — the employed window comes from the calendar', () => {
  // The register CANNOT hold a row for a day outside employment:
  // attendancePrefill builds its entries through `isEmployedOn`, so somebody
  // who joined on the 15th simply has no row for the 1st-14th. These pass only
  // the rows the register would really hold, and hand-feed no `outsideEmployment`
  // anywhere -- which is precisely what the Task 4 unit test did, and why it
  // never noticed that proration was unreachable in production.
  test('a 15th joiner is pro-rated from the sixteen rows that really exist', () => {
    const out = line({
      employment: employment({ joinedOn: new Date(Date.UTC(2026, 8, 15)) }),
      days: Array.from({ length: 16 }, (_, i) => day(i + 15)),
    });
    assert.equal(out.dayCounts.outsideEmployment, 0, 'the register never held such a row');
    assert.equal(out.earnings.base, 16000, 'sixteen days of September, not a full month');
    assert.equal(out.gross, 16000);
    assert.equal(out.payable, true);
  });

  test('a leaver is pro-rated to the exit day the same way', () => {
    const out = line({
      employment: employment({ exitedOn: new Date(Date.UTC(2026, 8, 10)) }),
      days: Array.from({ length: 10 }, (_, i) => day(i + 1)),
    });
    assert.equal(out.earnings.base, 10000, 'ten days, not thirty');
  });

  test('somebody who joined after the period ends earns nothing', () => {
    const out = line({
      employment: employment({ joinedOn: new Date(Date.UTC(2026, 9, 5)) }),
      days: [],
    });
    assert.equal(out.earnings.base, 0);
  });
});

describe('computePayLine — a partially locked month', () => {
  // Same root cause as the window above: the engine must never infer the
  // expected calendar from whichever rows it was handed. Ten locked days out
  // of thirty is a month nobody finished, not a month with twenty free days.
  test('fewer rows than employed days is blocked, not quietly paid in full', () => {
    const out = line({ days: Array.from({ length: 10 }, (_, i) => day(i + 1)) });
    assert.equal(out.payable, false);
    assert.ok(out.blockers.some((b) => b.reason === 'partial_attendance'));
    assert.equal(out.earnings.base, 30000, 'the preview is still the undeducted salary');
  });

  test('an entirely empty month is no_attendance, never partial_attendance', () => {
    assert.deepEqual(line({ days: [] }).blockers.map((b) => b.reason), ['no_attendance']);
  });

  test('a mid-month joiner with a complete register raises neither', () => {
    const out = line({
      employment: employment({ joinedOn: new Date(Date.UTC(2026, 8, 15)) }),
      days: Array.from({ length: 16 }, (_, i) => day(i + 15)),
    });
    assert.deepEqual(out.blockers, [], 'sixteen rows IS the whole of their month');
  });
});

describe('computePayLine — an unusable wage is never a zero-rupee payslip', () => {
  // `StaffEmployment` declares `wageAmount: { min: 0 }`, so zero is storable.
  // It is not a wage: unguarded, the run reports payable with a gross of 0 --
  // exactly the failure the no_wage blocker exists to prevent.
  test('a zero wage is not payable', () => {
    const out = line({ employment: employment({ wageAmount: 0 }), days: monthOf((d) => day(d)) });
    assert.equal(out.payable, false);
    assert.ok(out.blockers.some((b) => b.reason === 'no_wage'));
    assert.equal(out.gross, 0);
  });

  // Truthy, and matched by none of computeBase's four branches.
  test('a wage basis this engine cannot price is not payable', () => {
    const out = line({ employment: employment({ wageBasis: 'weekly' }), days: monthOf((d) => day(d)) });
    assert.equal(out.payable, false);
    assert.ok(out.blockers.some((b) => b.reason === 'no_wage'));
    assert.equal(out.gross, 0);
  });

  test('the four bases this engine does price stay payable', () => {
    for (const [wageBasis, wageAmount] of [['monthly', 30000], ['daily', 700], ['per_shift', 450], ['hourly', 100]]) {
      const out = line({
        employment: employment({ wageBasis, wageAmount }),
        days: monthOf((d) => day(d, { inTime: '09:00', outTime: '18:00' })),
      });
      assert.ok(!out.blockers.some((b) => b.reason === 'no_wage'), wageBasis);
    }
  });
});

describe('computePayLine — the period', () => {
  // `daysInMonth` divides the monthly wage. A missing one makes `dayRate` NaN
  // and `base` NaN, and `Math.max(0, NaN)` is NaN -- so the clamp that exists
  // to stop a bad figure reaching the payslip lets it straight through.
  // Refused at the door for the same reason a non-finite rule is.
  test('an unusable period is refused, not carried into the figures', () => {
    assert.throws(() => line({ period: { year: 2026, month: 9 } }), /period\.daysInMonth/);
    assert.throws(() => line({ period: { year: 2026, month: 9, daysInMonth: NaN } }), /period\.daysInMonth/);
    assert.throws(() => line({ period: { year: 2026, month: 9, daysInMonth: 27 } }), /period\.daysInMonth/);
    assert.throws(() => line({ period: { year: 2026, month: 9, daysInMonth: 30.5 } }), /period\.daysInMonth/);
    assert.throws(() => line({ period: { year: 2026, month: 13, daysInMonth: 30 } }), /period\.month/);
    assert.throws(() => line({ period: { year: 2026, month: 0, daysInMonth: 30 } }), /period\.month/);
    assert.throws(() => line({ period: { year: 0, month: 9, daysInMonth: 30 } }), /period\.year/);
  });

  test('a missing period names a field rather than producing NaN', () => {
    assert.throws(
      () => computePayLine({ employment: employment(), days: [], rules: {}, period: undefined }),
      /period\./
    );
  });

  test('every real month length is accepted', () => {
    for (const daysInMonth of [28, 29, 30, 31]) {
      assert.doesNotThrow(() => line({ period: { year: 2026, month: 2, daysInMonth }, days: [] }));
    }
  });
});

// The module's whole contract. A single `new Date()` here makes a payslip
// unreproducible, and a model import drags mongoose into a pure unit.
describe('purity', () => {
  // WARNING to whoever trips this: it is a RAW SOURCE GREP. It cannot tell code
  // from a comment or a string, so prose in a docstring that happens to contain
  // `new Date()` or `Date.now()` fails it even though the module is still pure.
  // The correct response is to REWORD THE PROSE. Never loosen the regex to
  // exempt comments: the same loosening would exempt the real thing, and this
  // grep is the only mechanism enforcing a contract the whole module rests on.
  const source = readFileSync(new URL('./payrollRules.service.js', import.meta.url), 'utf8');

  test('imports nothing from models', () => {
    assert.equal(/from\s+['"].*\/models\//.test(source), false);
  });

  test('never reads the clock', () => {
    assert.equal(/Date\.now\(\)/.test(source), false);
    assert.equal(/new Date\(\s*\)/.test(source), false);
  });
});
