
/**
 * Turning a day's rows into history.
 *
 * Two rules drive everything here.
 *
 * `lateMinutes` is computed ONCE, at lock, and then frozen on the row. If a
 * person's duty timing changes in March, February's lateness must still read
 * what it read in February — a lateness recomputed on every request would
 * silently rewrite the basis of a salary already paid.
 *
 * A day locks even when rows are wrong. Refusing to lock an incomplete day
 * would leave the register open for ever, which is worse than locking it with
 * the bad rows marked: `incomplete` is what the screen and project C both key
 * off to say "this needs a human".
 */

import { timingFor } from './attendanceTiming.service.js';

/** Rows where somebody actually turned up, so an in-time is expected. */
const WORKED = new Set(['present', 'half_day']);

/** @returns {number} signed minutes from `from` to `to`, both 'HH:mm'. */
export function minutesBetween(from, to) {
  const [fh, fm] = String(from).split(':').map(Number);
  const [th, tm] = String(to).split(':').map(Number);
  return th * 60 + tm - (fh * 60 + fm);
}

/**
 * @param {Array<object>} entries the day's rows
 * @param {Record<string,string>} wageBasisByStaffId staffId -> wageBasis
 * @param {Record<string,string>} dutyStartByStaffId staffId -> 'HH:mm'
 * @param {Record<string,string>} dutyEndByStaffId staffId -> 'HH:mm'
 * @param {number} graceMinutes the store's grace for the early/late fields
 * @returns {Array<object>} new rows with the timing fields and `incomplete` set
 */
export function finaliseEntries(entries, wageBasisByStaffId, dutyStartByStaffId, dutyEndByStaffId = {}, graceMinutes = 10) {
  return entries.map((entry) => {
    const key = String(entry.staffId);
    const basis = wageBasisByStaffId[key];
    const dutyStart = dutyStartByStaffId[key];
    const worked = WORKED.has(entry.status);

    let incomplete = false;
    let lateMinutes = null;
    let earlyArrivalMinutes = null;
    let earlyExitMinutes = null;
    let lateExitMinutes = null;

    if (worked) {
      if (!entry.inTime) incomplete = true;
      // `lateMinutes` stays raw (no grace) for payroll; the rest apply grace.
      ({ lateMinutes, earlyArrivalMinutes, earlyExitMinutes, lateExitMinutes } = timingFor({
        inTime: entry.inTime, outTime: entry.outTime,
        dutyStart, dutyEnd: dutyEndByStaffId[key], graceMinutes,
      }));

      if (basis === 'hourly' && !entry.outTime) incomplete = true;
      if (basis === 'per_shift' && (entry.shiftCount == null)) incomplete = true;
    }

    return { ...entry, lateMinutes, earlyArrivalMinutes, earlyExitMinutes, lateExitMinutes, incomplete };
  });
}
