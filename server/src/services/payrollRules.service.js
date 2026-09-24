/**
 * The deduction rules engine: one person, one period, one gross figure.
 *
 * PURE — no database, no clock, no argument-less `new Date`. Same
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

/**
 * Wage bases that pay for a calendar day the employee did not work.
 *
 * A weekly off (and an absence the rules choose not to deduct) is paid on
 * `monthly` only -- `daily`/`per_shift`/`hourly` bases pay for attendance,
 * and a day nobody attended earns nothing on them, deduction rule or not.
 * Paid LEAVE is different: it is a statutory entitlement that `daily` wage
 * earners keep too, so it gets its own, wider set below.
 */
const EARNS_ON_NON_WORKED_DAYS = new Set(['monthly']);

/** Wage bases on which a paid leave day earns money. */
const EARNS_ON_PAID_LEAVE = new Set(['monthly', 'daily']);

/**
 * The only four bases `computeBase` knows how to price.
 *
 * Restated rather than imported from `models/StaffEmployment.js` — importing
 * it would drag mongoose into a pure unit and break the purity test. The cost
 * of restating is that the two can drift; the guard against that is that a
 * basis this list does not name is REFUSED (`no_wage`) rather than priced at
 * zero, so drift surfaces as a blocked payslip and never as a silent ₹0 one.
 */
const WAGE_BASES = ['monthly', 'daily', 'per_shift', 'hourly'];

const dayStart = (d) => (d instanceof Date ? Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) : null);

/**
 * What each day of the period is worth, and why.
 *
 * Returns per-day reasoning as well as totals: a payslip has to be able to say
 * WHICH leave was the thirteenth, not merely that one was.
 */
export function classifyDays({ employment, days, rules, paidLeaveAlreadyTaken = 0 }) {
  const basis = employment?.wageBasis;
  const earnsOnNonWorked = EARNS_ON_NON_WORKED_DAYS.has(basis);
  const earnsOnPaidLeave = EARNS_ON_PAID_LEAVE.has(basis);
  const joined = dayStart(employment?.joinedOn);
  const exited = dayStart(employment?.exitedOn);

  // Date order, so the yearly leave allowance is consumed by the earliest
  // leave taken rather than by whichever row the database returned first.
  const ordered = [...(days || [])].sort((a, b) => dayStart(a.date) - dayStart(b.date));

  const dayCounts = {
    present: 0, halfDay: 0, weekOff: 0, paidLeave: 0, unpaidLeave: 0,
    absent: 0, lateDays: 0, outsideEmployment: 0, paidDays: 0, unpaidDays: 0,
  };
  const classified = [];
  const blockers = [];
  let leaveUsed = paidLeaveAlreadyTaken;

  for (const entry of ordered) {
    const at = dayStart(entry.date);
    const inEmployment = (joined === null || at >= joined) && (exited === null || at <= exited);

    if (!inEmployment) {
      dayCounts.outsideEmployment += 1;
      classified.push({
        date: entry.date, status: entry.status, paidFraction: 0,
        countsLate: false, inEmployment: false, leaveDecision: null,
      });
      continue;
    }

    if (entry.incomplete) blockers.push({ date: entry.date, reason: 'incomplete_attendance' });

    let status = entry.status;
    let paidFraction = 0;
    let leaveDecision = null;

    // A short day becomes a half day only when BOTH times exist. Project A
    // collects an out-time for hourly and per-shift staff only; without this
    // guard every monthly employee's every day falls under the threshold.
    if (status === 'present' && entry.inTime && entry.outTime
        && spanHours(entry.inTime, entry.outTime) < rules.halfDayThresholdHours) {
      status = 'half_day';
    }

    if (status === 'present') {
      dayCounts.present += 1;
      paidFraction = 1;
    } else if (status === 'half_day') {
      dayCounts.halfDay += 1;
      paidFraction = 0.5;
      dayCounts.unpaidDays += 0.5;
    } else if (status === 'week_off') {
      dayCounts.weekOff += 1;
      paidFraction = earnsOnNonWorked ? 1 : 0;
      // Never a shortfall: nobody was expected to work it.
    } else if (status === 'absent') {
      dayCounts.absent += 1;
      // absenceDeduction protects a fixed MONTHLY salary from losing money
      // for the day -- it is a monthly-only rule. On daily/per_shift/hourly
      // bases there is no salary to protect: the person earned nothing that
      // day regardless of the flag, so it is always an unpaid day there.
      // "Deducts nothing" is not the same as "was paid".
      if (earnsOnNonWorked && rules.absenceDeduction === 'none') {
        paidFraction = 1;
      } else {
        dayCounts.unpaidDays += 1;
      }
    } else if (status === 'leave') {
      // `null` means the rules decide. A boolean is a manager override, which
      // is honoured rather than recomputed -- but a PAID override still
      // consumes the allowance, or the allowance is bypassed by ticking it.
      let paid;
      if (entry.leavePaid === true) { paid = true; leaveDecision = 'override_paid'; }
      else if (entry.leavePaid === false) { paid = false; leaveDecision = 'override_unpaid'; }
      else {
        paid = leaveUsed < rules.paidLeavePerYear;
        leaveDecision = paid ? 'entitled' : 'exhausted';
      }
      if (paid) {
        leaveUsed += 1;
        dayCounts.paidLeave += 1;
        // Deliberately neither paidDays nor unpaidDays on per_shift/hourly:
        // paidFraction is 0 there, and nothing is added to unpaidDays. The
        // person was on APPROVED leave — not expected to work — so there is no
        // shortfall to charge them for, exactly as `week_off` reasons above.
        // (Contrast the absence branch, which IS a shortfall: nobody approved
        // it.) On monthly and daily the day earns in full instead.
        paidFraction = earnsOnPaidLeave ? 1 : 0;
      } else {
        dayCounts.unpaidLeave += 1;
        dayCounts.unpaidDays += 1;
      }
    }

    // Only a day somebody actually turned up for can be late.
    const countsLate = (status === 'present' || status === 'half_day')
      && Number.isFinite(entry.lateMinutes)
      && entry.lateMinutes > rules.lateGraceMinutes;
    if (countsLate) dayCounts.lateDays += 1;

    dayCounts.paidDays += paidFraction;
    classified.push({ date: entry.date, status, paidFraction, countsLate, inEmployment: true, leaveDecision });
  }

  dayCounts.paidDays = toPaise(dayCounts.paidDays);
  dayCounts.unpaidDays = toPaise(dayCounts.unpaidDays);
  return { classified, dayCounts, blockers };
}

/** Only these two are paid from the clock, so only these two can be blocked by
 *  a missing out-time. */
const NEEDS_HOURS = new Set(['hourly']);

/**
 * Hours, overtime hours and shifts, over the days inside employment.
 *
 * Overtime is measured PER DAY against the duty span. A monthly total would
 * let a short Tuesday cancel a long Monday, which is not how anybody who
 * worked the long Monday understands it.
 */
export function summariseWork({ employment, days, classified }) {
  const scheduled = spanHours(employment?.dutyStart, employment?.dutyEnd);
  const classifiedByDate = new Map(
    (classified || []).map((c) => [dayStart(c.date), c])
  );

  let hoursWorked = 0;
  let overtimeHours = 0;
  let shiftCount = 0;
  const blockers = [];

  for (const entry of days || []) {
    const row = classifiedByDate.get(dayStart(entry.date));
    if (!row?.inEmployment) continue;
    const worked = row.status === 'present' || row.status === 'half_day';
    if (!worked) continue;

    if (entry.inTime && entry.outTime) {
      const hours = spanHours(entry.inTime, entry.outTime);
      hoursWorked += hours;
      if (scheduled > 0) overtimeHours += Math.max(0, hours - scheduled);
    } else if (NEEDS_HOURS.has(employment?.wageBasis)) {
      blockers.push({ date: entry.date, reason: 'missing_hours' });
    }

    // They turned up; a null shiftCount means the register did not say how
    // many, not that they worked none. A half day is half a shift, not a whole
    // one: `computeBase` prices per_shift as shiftCount x wage, so counting a
    // whole shift here pays a worker sent home at midday in full.
    shiftCount += Number.isFinite(entry.shiftCount)
      ? entry.shiftCount
      : (row.status === 'half_day' ? 0.5 : 1);
  }

  return {
    hoursWorked: toPaise(hoursWorked),
    overtimeHours: toPaise(overtimeHours),
    shiftCount,
    blockers,
  };
}

/**
 * What the person earned before deductions, by wage basis.
 *
 * `monthly` starts from the WHOLE salary and lets Task 6 name each shortfall
 * as its own payslip line. The other three earn from what was actually worked,
 * so an absence deducts nothing there — it simply never earned.
 */
export function computeBase({ employment, dayCounts, work, rules, period }) {
  const basis = employment?.wageBasis;
  const wage = employment?.wageAmount;

  // The employed window comes from the CALENDAR, never from the rows handed in.
  //
  // `dayCounts.outsideEmployment` counts rows that fall outside
  // [joinedOn, exitedOn] — and the register cannot contain one:
  // `attendancePrefill.service.js` builds its entries through `isEmployedOn`,
  // so somebody who joined on the 15th has no `DailyAttendance` entry at all
  // for the 1st-14th. Counting rows can therefore only ever report zero, which
  // made every mid-month joiner draw a full month's salary. Deriving the
  // window from the period's own first and last day needs no rows to exist.
  const first = Date.UTC(period.year, period.month - 1, 1); // period.month is 1-12
  const last = Date.UTC(period.year, period.month - 1, period.daysInMonth);
  const joinedAt = dayStart(employment?.joinedOn);
  const exitedAt = dayStart(employment?.exitedOn);
  const from = joinedAt && joinedAt > first ? joinedAt : first;
  const to = exitedAt && exitedAt < last ? exitedAt : last;
  const employedDays = to < from ? 0 : Math.round((to - from) / 86400000) + 1;

  if (!basis || !Number.isFinite(wage)) return { base: 0, dayRate: 0, employedDays };

  const divisor = rules.monthlyDaysBasis === 'fixed_30' ? 30 : period.daysInMonth;
  const dayRate = basis === 'monthly' ? toPaise(wage / divisor)
    : basis === 'daily' ? wage
    : 0;

  let base = 0;
  if (basis === 'monthly') {
    // Pro-rated by employment, not by attendance: a day before joining is not
    // an absence, it is outside the job.
    base = employedDays >= period.daysInMonth ? wage : toPaise(dayRate * employedDays);
  } else if (basis === 'daily') {
    base = toPaise(wage * (dayCounts.paidDays || 0));
  } else if (basis === 'per_shift') {
    base = toPaise(wage * (work.shiftCount || 0));
  } else if (basis === 'hourly') {
    // Overtime hours are paid at the multiplier in `computeOvertime`; counting
    // them here as well would pay them twice.
    const ordinary = Math.max(0, (work.hoursWorked || 0) - (work.overtimeHours || 0));
    base = toPaise(wage * ordinary);
  }

  return { base: toPaise(base), dayRate, employedDays };
}

/**
 * Overtime earning. Hourly only — see the spec.
 *
 * A per-shift worker who works an extra shift is already paid for it, because
 * `computeBase` multiplies by `shiftCount`; a multiplier here would pay that
 * shift twice. Monthly and daily earn none.
 */
export function computeOvertime({ employment, work, rules }) {
  if (employment?.wageBasis !== 'hourly') return 0;
  if (!Number.isFinite(employment?.wageAmount)) return 0;
  return toPaise((work?.overtimeHours || 0) * employment.wageAmount * rules.overtimeMultiplier);
}

/**
 * What one day off costs, whatever the basis.
 *
 * Needed because the late-to-absence rule cuts *a day* from everybody, and a
 * per-shift or hourly worker has no day rate of their own. Their day is a
 * shift, or a scheduled day of hours.
 */
function cutRateForOneDay({ employment, dayRate }) {
  const wage = employment?.wageAmount;
  if (!Number.isFinite(wage)) return 0;
  if (employment.wageBasis === 'per_shift') return wage;
  if (employment.wageBasis === 'hourly') return toPaise(wage * spanHours(employment.dutyStart, employment.dutyEnd));
  return dayRate || 0;
}

/**
 * Deductions, one labelled line each — never a lump sum.
 *
 * A payslip reading "deductions ₹1,200" starts arguments; one reading "6 lates
 * → 2 days, ₹1,200" ends them. That is the whole reason this engine exists.
 *
 * Absence, unpaid leave and half days are lines for `monthly` ONLY, because
 * only a monthly salary starts from the full amount. The other bases never
 * earned for those days, so deducting would charge them a second time.
 */
export function computeDeductions({ employment, dayCounts, dayRate, rules }) {
  const lines = [];
  const isMonthly = employment?.wageBasis === 'monthly';

  if (isMonthly && rules.absenceDeduction === 'full_day' && dayCounts.absent > 0) {
    lines.push({
      ruleKey: 'absent_days',
      label: `${dayCounts.absent} ${dayCounts.absent === 1 ? 'absence' : 'absences'}`,
      basis: { days: dayCounts.absent },
      days: dayCounts.absent,
      amount: toPaise(dayCounts.absent * dayRate),
    });
  }

  if (isMonthly && dayCounts.unpaidLeave > 0) {
    lines.push({
      ruleKey: 'unpaid_leave',
      label: `${dayCounts.unpaidLeave} unpaid leave`,
      basis: { days: dayCounts.unpaidLeave, allowance: rules.paidLeavePerYear },
      days: dayCounts.unpaidLeave,
      amount: toPaise(dayCounts.unpaidLeave * dayRate),
    });
  }

  if (isMonthly && dayCounts.halfDay > 0) {
    const days = toPaise(dayCounts.halfDay * 0.5);
    lines.push({
      ruleKey: 'half_day',
      label: `${dayCounts.halfDay} half ${dayCounts.halfDay === 1 ? 'day' : 'days'}`,
      basis: { days: dayCounts.halfDay },
      days,
      amount: toPaise(days * dayRate),
    });
  }

  // Lateness takes back pay that WAS earned, so it applies to every basis.
  // The remainder is discarded at the period boundary: a carried remainder is
  // invisible state that makes a payslip unexplainable from its own period.
  if (rules.latesPerDayCut > 0 && dayCounts.lateDays >= rules.latesPerDayCut) {
    const days = Math.floor(dayCounts.lateDays / rules.latesPerDayCut);
    lines.push({
      ruleKey: 'late_to_absence',
      label: `${dayCounts.lateDays} lates → ${days} ${days === 1 ? 'day' : 'days'}`,
      basis: { lates: dayCounts.lateDays, per: rules.latesPerDayCut },
      days,
      amount: toPaise(days * cutRateForOneDay({ employment, dayRate })),
    });
  }

  return lines;
}

/**
 * Refuse a period this engine cannot divide by.
 *
 * `daysInMonth` is the divisor for a monthly wage, and `year`/`month` are what
 * the employed window is measured between. A missing or non-numeric
 * `daysInMonth` makes `dayRate` NaN, then `base` NaN — and `Math.max(0, NaN)`
 * is NaN, not 0, so the clamp that exists to keep a bad figure off the payslip
 * lets it straight through. Same call `resolvePayrollRules` makes about a
 * non-finite rule, and for the same stated reason: a silently poisoned figure
 * is a wrong payslip nobody can trace, whereas a throw lands on the owner's
 * screen the moment the run is computed.
 */
function assertPeriod(period) {
  const { year, month, daysInMonth } = period || {};
  if (!Number.isInteger(year) || year < 1) {
    throw new Error(`period.year must be a positive whole number, got ${year} (${typeof year})`);
  }
  if (!Number.isInteger(month) || month < 1 || month > 12) {
    throw new Error(`period.month must be a whole number from 1 to 12, got ${month} (${typeof month})`);
  }
  if (!Number.isInteger(daysInMonth) || daysInMonth < 28 || daysInMonth > 31) {
    throw new Error(`period.daysInMonth must be a whole number from 28 to 31, got ${daysInMonth} (${typeof daysInMonth})`);
  }
}

/**
 * One person, one period, one gross figure — the module's only public entry
 * point. Everything above is exported for its own tests; the pay run calls
 * this.
 *
 * `payable: false` is not an error. A draft run computes and displays anyway,
 * because the owner needs to see the month to know what to fix; it is
 * APPROVAL that refuses. The exception is a missing wage, where there is no
 * figure to preview — a zero-rupee payslip for somebody who worked all month
 * is the precise failure project A's design warns about.
 */
export function computePayLine({
  employment,
  days,
  rules: rawRules,
  period,
  paidLeaveAlreadyTaken = 0,
  incentiveTotal = 0,
}) {
  assertPeriod(period);
  const rules = resolvePayrollRules(rawRules);
  const { classified, dayCounts, blockers: dayBlockers } = classifyDays({
    employment, days, rules, paidLeaveAlreadyTaken,
  });
  const work = summariseWork({ employment, days, classified });
  const blockers = [...dayBlockers, ...work.blockers];

  const { base, dayRate, employedDays } = computeBase({ employment, dayCounts, work, rules, period });

  // No attendance at all is not "a month with no deductions" -- it is a month
  // nobody locked. Left unblocked, every monthly employee draws a full salary
  // off an empty register.
  //
  // A PARTLY locked month is the same failure at a smaller scale: ten locked
  // days out of thirty deducts for ten and lets the other twenty cost nothing.
  // The expected count is the employed window (calendar-derived, above), never
  // `days.length` -- inferring the month from the rows handed in is the very
  // mistake this blocker exists to catch.
  if (!(days || []).length) blockers.push({ date: null, reason: 'no_attendance' });
  else if (days.length < employedDays) blockers.push({ date: null, reason: 'partial_attendance' });

  // A basis this engine cannot price, or a wage of zero, is NOT a wage.
  // `StaffEmployment` stores `wageAmount` with `min: 0`, so zero is a value the
  // database will hold; an unrecognised basis ('weekly', say) is truthy and
  // matches none of `computeBase`'s branches. Either one used to produce a
  // payable, zero-rupee payslip -- precisely what `no_wage` exists to prevent.
  const hasWage = WAGE_BASES.includes(employment?.wageBasis)
    && Number.isFinite(employment?.wageAmount) && employment.wageAmount > 0;
  if (!hasWage) blockers.unshift({ date: null, reason: 'no_wage' });
  const overtime = computeOvertime({ employment, work, rules });
  const deductions = hasWage ? computeDeductions({ employment, dayCounts, dayRate, rules }) : [];
  const incentives = Number.isFinite(incentiveTotal) ? incentiveTotal : 0;

  const deducted = deductions.reduce((sum, d) => sum + d.amount, 0);
  // Clamped at zero: a month whose deductions exceed the wage produces no pay,
  // not a debt. A debt is a decision a person makes, and it belongs in the C1
  // ledger as a row somebody signed for.
  const gross = hasWage ? toPaise(Math.max(0, base + overtime - deducted + incentives)) : 0;

  return {
    payable: blockers.length === 0,
    blockers,
    dayCounts,
    work,
    earnings: { base, overtime, incentives },
    deductions,
    gross,
  };
}
