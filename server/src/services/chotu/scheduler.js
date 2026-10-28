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

/**
 * @param {{
 *   restaurant: object,
 *   now: Date,
 *   signals: { shifts: Array<{ shiftDate: Date, openedAt?: Date, closedAt?: Date,
 *     status: 'open'|'closed', autoClosed?: boolean }>, lastBillAt: Date|null, openNow: boolean },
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
