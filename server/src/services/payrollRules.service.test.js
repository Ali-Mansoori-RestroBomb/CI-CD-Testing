import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  PAYROLL_RULE_DEFAULTS,
  resolvePayrollRules,
  minutesOfDay,
  spanHours,
} from './payrollRules.service.js';

// Shared fixtures for all tasks 1-7
const PERIOD = {
  year: 2026,
  month: 1, // January
  startDate: new Date(Date.UTC(2026, 0, 1)),
  endDate: new Date(Date.UTC(2026, 0, 31)),
};

const day = (dateNumber, over = {}) => ({
  date: new Date(Date.UTC(PERIOD.year, PERIOD.month, dateNumber)),
  status: 'present',
  inTime: null,
  outTime: null,
  ...over,
});

const employment = (over = {}) => ({
  staffId: 'staff_1',
  designation: 'Kitchen Staff',
  employmentType: 'permanent',
  joiningDate: new Date(Date.UTC(2025, 0, 1)),
  exitDate: null,
  wageBasis: 'monthly',
  wageAmount: 15000,
  dutyStart: '09:00',
  dutyEnd: '18:00',
  weeklyOff: [0], // Sunday
  ...over,
});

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
