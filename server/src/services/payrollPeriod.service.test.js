// server/src/services/payrollPeriod.service.test.js
//
// Pure, so no MongoMemoryServer and no hooks — this suite runs in
// milliseconds. It exists because every one of these boundaries is a place a
// month of somebody's pay can silently go missing.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  daysInMonth, monthBounds, entitlementWindowStart, periodLabel,
} from './payrollPeriod.service.js';

const ymd = (d) => d.toISOString().slice(0, 10);

describe('daysInMonth', () => {
  test('knows the ordinary months', () => {
    assert.equal(daysInMonth(2026, 9), 30);
    assert.equal(daysInMonth(2026, 1), 31);
    assert.equal(daysInMonth(2026, 2), 28);
  });

  test('knows a leap February', () => {
    assert.equal(daysInMonth(2028, 2), 29);
  });

  test('refuses a month it cannot measure rather than returning NaN', () => {
    // NaN here becomes a NaN day rate, then a NaN payslip.
    assert.throws(() => daysInMonth(2026, 0), /month/);
    assert.throws(() => daysInMonth(2026, 13), /month/);
    assert.throws(() => daysInMonth('2026', 9), /year/);
  });
});

describe('monthBounds', () => {
  test('spans the first to the last day, inclusive, at UTC midnight', () => {
    const { from, to } = monthBounds(2026, 9);
    assert.equal(ymd(from), '2026-09-01');
    assert.equal(ymd(to), '2026-09-30');
    assert.equal(from.getUTCHours(), 0);
    assert.equal(to.getUTCHours(), 0);
  });

  test('February 2028 ends on the 29th', () => {
    assert.equal(ymd(monthBounds(2028, 2).to), '2028-02-29');
  });
});

describe('entitlementWindowStart', () => {
  const period = { year: 2026, month: 9 };

  test('financial_year: the 1st of April of the year the period falls in', () => {
    const at = entitlementWindowStart({ rules: { leaveResetOn: 'financial_year' }, period, joinedOn: null });
    assert.equal(ymd(at), '2026-04-01');
  });

  test('financial_year: a March period belongs to the PREVIOUS April', () => {
    const at = entitlementWindowStart({
      rules: { leaveResetOn: 'financial_year' }, period: { year: 2026, month: 3 }, joinedOn: null,
    });
    assert.equal(ymd(at), '2025-04-01');
  });

  test('calendar_year: the 1st of January', () => {
    const at = entitlementWindowStart({ rules: { leaveResetOn: 'calendar_year' }, period, joinedOn: null });
    assert.equal(ymd(at), '2026-01-01');
  });

  test('joining_anniversary: the most recent anniversary on or before the period start', () => {
    const at = entitlementWindowStart({
      rules: { leaveResetOn: 'joining_anniversary' }, period, joinedOn: new Date(Date.UTC(2023, 5, 12)),
    });
    assert.equal(ymd(at), '2026-06-12');
  });

  test('joining_anniversary: an anniversary later in the year falls back to last year', () => {
    const at = entitlementWindowStart({
      rules: { leaveResetOn: 'joining_anniversary' }, period, joinedOn: new Date(Date.UTC(2023, 10, 20)),
    });
    assert.equal(ymd(at), '2025-11-20');
  });

  // A joining date is optional on StaffEmployment, and "no anniversary" is not
  // "no entitlement year" — falling through to zero would hand everybody a
  // fresh allowance every month.
  test('joining_anniversary with no joining date uses the financial year', () => {
    const at = entitlementWindowStart({
      rules: { leaveResetOn: 'joining_anniversary' }, period, joinedOn: null,
    });
    assert.equal(ymd(at), '2026-04-01');
  });

  test('a 29 February joining date does not vanish in a non-leap year', () => {
    const at = entitlementWindowStart({
      rules: { leaveResetOn: 'joining_anniversary' },
      period: { year: 2026, month: 6 }, joinedOn: new Date(Date.UTC(2024, 1, 29)),
    });
    assert.equal(ymd(at), '2026-02-28');
  });
});

describe('periodLabel', () => {
  test('reads the way an owner would say it', () => {
    assert.equal(periodLabel({ year: 2026, month: 9 }), 'September 2026');
  });
});
