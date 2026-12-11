// server/src/services/payrollPeriod.service.js
/**
 * The calendar a pay run is measured against.
 *
 * PURE — no database, no clock. Same discipline as payrollRules.service.js and
 * adjustmentBalance.service.js: every one of these boundaries decides whether
 * a day of somebody's pay exists, and a boundary that depends on ambient state
 * cannot be reproduced when they dispute it.
 *
 * Dates are UTC-midnight markers for IST business dates, the same convention
 * `DailyAttendance.date` stores and `attendancePrefill.service.js` reads. IST
 * has no DST, so whole-day arithmetic in UTC is exact.
 */

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

function assertYearMonth(year, month) {
  if (!Number.isInteger(year) || year < 2000 || year > 2200) {
    throw new Error(`year must be a whole year between 2000 and 2200, got ${year} (${typeof year})`);
  }
  if (!Number.isInteger(month) || month < 1 || month > 12) {
    throw new Error(`month must be a whole number from 1 to 12, got ${month} (${typeof month})`);
  }
}

/**
 * Length of the month, 1-12.
 *
 * Throwing beats returning NaN: `daysInMonth` is the divisor for a monthly day
 * rate, and a NaN divisor makes a NaN payslip that `Math.max(0, NaN)` will not
 * clamp. Same call `computePayLine`'s own `assertPeriod` makes.
 */
export function daysInMonth(year, month) {
  assertYearMonth(year, month);
  // Day 0 of the NEXT month is the last day of this one.
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** `from` is the 1st, `to` is the last day — both inclusive, both UTC midnight. */
export function monthBounds(year, month) {
  assertYearMonth(year, month);
  return {
    from: new Date(Date.UTC(year, month - 1, 1)),
    to: new Date(Date.UTC(year, month - 1, daysInMonth(year, month))),
  };
}

/**
 * When the current leave-entitlement year began, for counting how much paid
 * leave a person has already used before this period.
 *
 * `joining_anniversary` with no joining date falls back to the financial year.
 * "No anniversary" is not "no entitlement year": returning the epoch would
 * count every leave the person has ever taken, and returning the period start
 * would hand them a fresh allowance every month. The financial year is the
 * same answer the default policy gives, so the fallback is boring rather than
 * surprising.
 */
export function entitlementWindowStart({ rules, period, joinedOn }) {
  const { year, month } = period;
  assertYearMonth(year, month);
  const policy = rules?.leaveResetOn || 'financial_year';

  if (policy === 'calendar_year') return new Date(Date.UTC(year, 0, 1));

  if (policy === 'joining_anniversary' && joinedOn) {
    const j = new Date(joinedOn);
    const jm = j.getUTCMonth();
    const jd = j.getUTCDate();
    const periodStart = Date.UTC(year, month - 1, 1);
    // A 29 February anniversary in a non-leap year rolls back to the 28th
    // rather than forward into March — the anniversary must never land AFTER
    // the period it is supposed to precede.
    const clamp = (y) => {
      const last = new Date(Date.UTC(y, jm + 1, 0)).getUTCDate();
      return new Date(Date.UTC(y, jm, Math.min(jd, last)));
    };
    const thisYear = clamp(year);
    return thisYear.getTime() <= periodStart ? thisYear : clamp(year - 1);
  }

  // financial_year (the default), and the anniversary fallback.
  // The Indian financial year runs 1 April to 31 March.
  return new Date(Date.UTC(month >= 4 ? year : year - 1, 3, 1));
}

/** How an owner says it on a screen or a payslip. */
export function periodLabel({ year, month }) {
  assertYearMonth(year, month);
  return `${MONTHS[month - 1]} ${year}`;
}
