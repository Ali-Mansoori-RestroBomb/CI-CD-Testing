/**
 * B4.1 (#207) — which Chotu slots are due for a store right now.
 *
 * Pure: no database, no clock of its own. The caller hands in the store, the
 * instant and the few facts read from the database (`signals`); it gets back
 * the slots that should fire. Each slot has a `key` (one per local day, or per
 * quarter-hour for the sweep) so the caller can claim it exactly once, and a
 * catch-up window so a missed tick still sends, but a 3pm "good morning" never does.
 */
import { businessDayKey } from '../../utils/analyticsPeriod.js';
import { businessDayOffsetMinutes, isRestaurantOpen } from '../../utils/operatingHours.js';
import { businessWindow } from '../../utils/businessWindow.js';
import { parseTimeToMinutes } from '../../utils/serviceSlots.js';
import { localParts, zonedInstant } from './clock.js';

export const SCHEDULE = Object.freeze({
  morning: '09:00',
  morningCatchUpUntil: '12:00',
  nightDelayMin: 30,
  lunchFloorMin: 90,
  forgotShiftMin: 180,
  noHoursFloor: '21:00',
  noHoursNominalClose: '23:00',
  billQuietMin: 60,
  nightCatchUpMin: 360,
  sweepEveryMin: 15,
  staleClaimMin: 15,
  maxAttempts: 3,
});

const MONDAY = 1;
const pad = (n) => String(n).padStart(2, '0');
const MIN = 60000;
const addMin = (instant, mins) => new Date(instant.getTime() + mins * MIN);

/** `ymd` moved by `days` calendar days. */
function shiftYmd(ymd, days) {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/**
 * The scheduled close of `businessDay` from its weekday's `operatingHours`
 * entry, or null when that day has no usable hours. `closes < opens` closes
 * on the next calendar day; `opens == closes` is a 24-hour store, which has
 * no close to follow, so it counts as no hours.
 */
function scheduledCloseOf(restaurant, businessDay, tz) {
  const dow = new Date(`${businessDay}T00:00:00Z`).getUTCDay();
  const entry = (restaurant?.settings?.operatingHours || []).find((h) => h?.dayOfWeek === dow);
  if (!entry) return { entry: null, close: null };
  const opens = parseTimeToMinutes(entry.opens);
  const closes = parseTimeToMinutes(entry.closes);
  if (entry.closed || opens == null || closes == null || opens === closes) return { entry, close: null };
  const ymd = closes < opens ? shiftYmd(businessDay, 1) : businessDay;
  return { entry, close: zonedInstant(ymd, closes, tz) };
}

/**
 * When the night check-in for `businessDay` fires (spec §3.3). `shifts` are the
 * ones whose shiftDate falls in that business day; `lastBillAt` is that day's
 * last settled bill — ignored if before the day, but kept if paid after it ends
 * (a carried table paid past the cut still closes its own day; the cap below
 * then fires at the day end). Returns `{ fireAt, case }` or null when there is no
 * night (closed day, or no hours and no bill). The fire time can move while the
 * day is live — a new shift or bill reshapes it on the next tick — so callers
 * judge "due" against `now` each time rather than storing it.
 */
export function nightFireAt({ restaurant, businessDay, shifts = [], lastBillAt = null }) {
  const tz = restaurant?.settings?.timezone || 'Asia/Kolkata';
  const { start, end } = businessWindow(restaurant, businessDay, businessDay);
  const bill = lastBillAt && lastBillAt >= start ? new Date(lastBillAt) : null;
  const { entry, close } = scheduledCloseOf(restaurant, businessDay, tz);

  // A day marked shut with nothing on it: nothing to check in on. If it
  // traded anyway, it falls through as a day with no hours.
  if (entry?.closed && !shifts.length && !bill) return null;

  // Case 4: last bill + 60 min, but not before 21:00 (a mid-day lull is not
  // closing time) and never past the day's own end.
  const byBill = () => {
    if (!bill) return null;
    const quiet = addMin(bill, SCHEDULE.billQuietMin);
    const floor = zonedInstant(businessDay, SCHEDULE.noHoursFloor, tz);
    const at = quiet > floor ? quiet : floor;
    return { fireAt: at < end ? at : end, case: 4 };
  };

  // Case 3: someone forgot to close (or the day boundary auto-closed it).
  // Service may still be running, so wait for the long force-fire.
  if (shifts.some((s) => s.status === 'open' || s.autoClosed)) {
    const nominal = close || zonedInstant(businessDay, SCHEDULE.noHoursNominalClose, tz);
    return { fireAt: addMin(nominal, SCHEDULE.forgotShiftMin), case: 3 };
  }

  // Cases 1/5: the latest real close, if it is late enough to be the final one.
  // Nothing is open (checked above), so "none opens within 30 min" holds until
  // a shift opens — and then the check above takes over on the next tick.
  const floor = close
    ? addMin(close, -SCHEDULE.lunchFloorMin)
    : zonedInstant(businessDay, SCHEDULE.noHoursFloor, tz);
  const lastClose = shifts
    .filter((s) => s.status === 'closed' && s.closedAt)
    .reduce((max, s) => (!max || s.closedAt > max ? new Date(s.closedAt) : max), null);
  if (lastClose && lastClose >= floor) {
    return { fireAt: addMin(lastClose, SCHEDULE.nightDelayMin), case: close ? 1 : 5 };
  }

  // Only early closes (a lunch shift), or no shifts at all.
  if (!close) return byBill();
  return { fireAt: addMin(close, SCHEDULE.nightDelayMin), case: shifts.length ? 'gap' : 2 };
}

/**
 * @param {{
 *   restaurant: object,
 *   now: Date,
 *   signals: { shifts: Array<{ shiftDate: Date, openedAt?: Date, closedAt?: Date,
 *     status: 'open'|'closed', autoClosed?: boolean }>,
 *     lastBillAtByDay: { [businessDay: string]: Date|null }, openNow: boolean },
 * }} input
 * @returns {Array<{ slot: 'morning'|'monday'|'night'|'sweep', key: string, businessDay: string, fireAt: Date }>}
 */
export function dueSlots({ restaurant, now, signals }) {
  const tz = restaurant?.settings?.timezone || 'Asia/Kolkata';
  const offset = businessDayOffsetMinutes(restaurant);
  const dayOf = (instant) => businessDayKey(instant, tz, offset);
  const due = [];
  const local = localParts(now, tz);

  // Monday replaces the morning note rather than adding to it.
  const morningAt = zonedInstant(local.ymd, SCHEDULE.morning, tz);
  const morningEnd = zonedInstant(local.ymd, SCHEDULE.morningCatchUpUntil, tz);
  if (morningAt <= now && now < morningEnd) {
    due.push({
      slot: local.dow === MONDAY ? 'monday' : 'morning',
      key: local.ymd,
      businessDay: dayOf(morningAt),
      fireAt: morningAt,
    });
  }

  // Night: a 01:10 close for a 00:00-cut store lands in the next business day,
  // so yesterday's night is judged too. Catch-up is fire time + 6 h.
  const today = dayOf(now);
  for (const day of [shiftYmd(today, -1), today]) {
    const { start, end } = businessWindow(restaurant, day, day);
    const shifts = (signals?.shifts || []).filter((s) => s.shiftDate >= start && s.shiftDate < end);
    const lastBillAt = signals?.lastBillAtByDay?.[day] ?? null;
    const night = nightFireAt({ restaurant, businessDay: day, shifts, lastBillAt });
    if (night && night.fireAt <= now && now < addMin(night.fireAt, SCHEDULE.nightCatchUpMin)) {
      due.push({ slot: 'night', key: day, businessDay: day, fireAt: night.fireAt });
    }
  }

  // The sweep only looks while the shop is trading.
  if (signals?.openNow || isRestaurantOpen(restaurant, now)) {
    const step = SCHEDULE.sweepEveryMin * 60000;
    const fireAt = new Date(Math.floor(now.getTime() / step) * step);
    const q = localParts(fireAt, tz);
    due.push({
      slot: 'sweep',
      key: `${q.ymd}T${pad(Math.floor(q.minute / 60))}:${pad(q.minute % 60)}`,
      businessDay: dayOf(fireAt),
      fireAt,
    });
  }

  return due;
}
