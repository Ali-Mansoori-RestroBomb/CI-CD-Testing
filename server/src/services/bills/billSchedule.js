// Pure date rules for recurring utility bills. No I/O, no model imports.
import { businessDayKey } from '../../utils/analyticsPeriod.js';
import { businessDayOffsetMinutes } from '../../utils/operatingHours.js';

const MS_DAY = 86400000;

const parseYmd = (ymd) => {
  const [y, m, d] = ymd.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
};
const fmtUtc = (ms) => new Date(ms).toISOString().slice(0, 10);

export function addDaysYmd(ymd, n) {
  return fmtUtc(parseYmd(ymd) + n * MS_DAY);
}

const splitKey = (periodKey) => {
  const [y, m] = periodKey.split('-').map(Number);
  return { y, m };
};

export function fallsInPeriod(bill, periodKey) {
  const { m } = splitKey(periodKey);
  if (bill.cycle === 'quarterly') return (((m - bill.startMonth) % 3) + 3) % 3 === 0;
  if (bill.cycle === 'yearly') return m === bill.startMonth;
  return true;
}

export function dueDateFor(dueDay, periodKey) {
  const { y, m } = splitKey(periodKey);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const day = Math.min(dueDay, last);
  return `${periodKey}-${String(day).padStart(2, '0')}`;
}

export function periodsAround(todayYmd) {
  const { y, m } = splitKey(todayYmd.slice(0, 7));
  const key = (yy, mm) => `${yy}-${String(mm).padStart(2, '0')}`;
  return [key(y, m), m === 12 ? key(y + 1, 1) : key(y, m + 1)];
}

const daysUntil = (dueYmd, todayYmd) => Math.round((parseYmd(dueYmd) - parseYmd(todayYmd)) / MS_DAY);

export function displayState(occ, todayYmd) {
  if (occ.status === 'paid') return 'paid';
  if (occ.status === 'skipped') return 'skipped';
  const d = daysUntil(occ.dueDate, todayYmd);
  if (d < 0) return 'overdue';
  if (d <= 3) return 'due_soon';
  return 'upcoming';
}

export function reminderSlot(dueYmd, todayYmd, localHHmm) {
  if (localHHmm < '09:00') return null;
  const d = daysUntil(dueYmd, todayYmd);
  if (d === 3) return 'before_3d';
  if (d === 0) return 'due_day';
  if (d < 0) return `overdue:${todayYmd}`;
  return null;
}

export function localNow(timeZone, now = new Date()) {
  const ymd = new Intl.DateTimeFormat('en-CA', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(now);
  const hhmm = new Intl.DateTimeFormat('en-GB', {
    timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).format(now);
  return { ymd, hhmm };
}

/**
 * The outlet's BUSINESS date right now ('YYYY-MM-DD'): its timezone and its
 * `settings.businessDayStart` — the same day the drawer, the shift and the
 * daily report call "today". Pay validation and the default paid-on date use
 * this, so a bill paid at 01:00 before a 06:00 day start lands on the shift
 * that is actually open.
 */
export function businessToday(restaurant, now = new Date()) {
  return businessDayKey(now, restaurant?.settings?.timezone || 'Asia/Kolkata', businessDayOffsetMinutes(restaurant));
}

/**
 * The Expense's `occurredAt` for a bill paid on `paidOn`. Paid today → the
 * real instant, so a cash payment falls inside the shift that is open now
 * (drawer close selects expenses by occurredAt within the shift window).
 * Back-dated → noon of that day in the OUTLET's timezone.
 */
export function paidOnInstant(paidOn, todayYmd, timeZone = 'Asia/Kolkata', now = new Date()) {
  if (paidOn === todayYmd) return new Date(now);
  const [y, m, d] = paidOn.split('-').map(Number);
  const guess = Date.UTC(y, m - 1, d, 12);
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(new Date(guess));
  const g = (t) => Number(parts.find((p) => p.type === t).value);
  const seen = Date.UTC(g('year'), g('month') - 1, g('day'), g('hour'), g('minute'), g('second'));
  return new Date(guess - (seen - guess));
}
