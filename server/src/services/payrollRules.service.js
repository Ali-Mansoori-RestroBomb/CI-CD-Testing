/**
 * The deduction rules engine: one person, one period, one gross figure.
 *
 * PURE — no database, no clock, no `new Date()` without arguments. Same
 * discipline as `adjustmentBalance.service.js`, and for the same reason: this
 * decides money, and money that depends on ambient state cannot be reproduced
 * when somebody disputes it. Everything impure (loading employment, loading
 * the month's attendance, counting leave already taken, summing incentives)
 * belongs to the caller and arrives as plain data.
 *
 * Design: `docs/superpowers/specs/2026-09-18-hrms-payroll-run-design.md`.
 */
import { toPaise } from './adjustmentBalance.service.js';

export { toPaise };

export const PAYROLL_RULE_DEFAULTS = Object.freeze({
  lateGraceMinutes: 10,
  latesPerDayCut: 3,
  absenceDeduction: 'full_day',
  halfDayThresholdHours: 4,
  overtimeMultiplier: 1.5,
  paidLeavePerYear: 12,
  leaveResetOn: 'financial_year',
  monthlyDaysBasis: 'calendar',
  advanceRecoveryMode: 'full',
  advanceRecoveryMaxPercent: 50,
});

const ENUMS = {
  absenceDeduction: ['full_day', 'none'],
  leaveResetOn: ['financial_year', 'calendar_year', 'joining_anniversary'],
  monthlyDaysBasis: ['calendar', 'fixed_30'],
  advanceRecoveryMode: ['full', 'capped_percent'],
};

/**
 * Merge a restaurant's stored rules over the defaults, refusing anything
 * unusable rather than coercing it.
 *
 * Throwing is deliberate, and the same call this codebase already makes in
 * `computeBalances`: a silently coerced rule is a wrong payslip that nobody
 * can trace, whereas a throw lands on the owner's screen the moment the rule
 * is saved or a run is computed.
 */
export function resolvePayrollRules(raw) {
  const rules = { ...PAYROLL_RULE_DEFAULTS };
  for (const key of Object.keys(PAYROLL_RULE_DEFAULTS)) {
    const value = raw?.[key];
    if (value === undefined || value === null) continue;

    if (ENUMS[key]) {
      if (!ENUMS[key].includes(value)) {
        throw new Error(`${key} must be one of ${ENUMS[key].join(', ')}, got ${value}`);
      }
      rules[key] = value;
      continue;
    }

    if (!Number.isFinite(value) || value < 0) {
      throw new Error(`${key} must be a number of at least 0, got ${value} (${typeof value})`);
    }
    rules[key] = value;
  }
  return rules;
}

const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** Minutes past midnight, or null for anything that is not an 'HH:mm' string. */
export function minutesOfDay(hhmm) {
  const match = typeof hhmm === 'string' ? hhmm.match(HHMM) : null;
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

/**
 * Hours between two 'HH:mm' times.
 *
 * An end at or before the start crossed midnight and gains 24 hours — a
 * kitchen closing at 00:30 is the ordinary case, not an edge one. An
 * unparseable time yields 0: an engine that invents hours from a missing
 * out-time is inventing wages.
 */
export function spanHours(from, to) {
  const start = minutesOfDay(from);
  const end = minutesOfDay(to);
  if (start === null || end === null) return 0;
  const minutes = end > start ? end - start : end - start + 24 * 60;
  return minutes / 60;
}
