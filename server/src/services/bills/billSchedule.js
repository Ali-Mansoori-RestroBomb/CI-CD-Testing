// Pure date rules for recurring utility bills. No I/O, no model imports.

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
