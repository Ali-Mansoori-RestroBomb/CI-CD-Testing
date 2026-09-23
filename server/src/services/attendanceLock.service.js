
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
 * @returns {Array<object>} new rows with `lateMinutes` and `incomplete` set
 */
export function finaliseEntries(entries, wageBasisByStaffId, dutyStartByStaffId) {
  return entries.map((entry) => {
    const key = String(entry.staffId);
    const basis = wageBasisByStaffId[key];
    const dutyStart = dutyStartByStaffId[key];
    const worked = WORKED.has(entry.status);

    let incomplete = false;
    let lateMinutes = null;

    if (worked) {
      if (!entry.inTime) incomplete = true;
      else if (dutyStart) lateMinutes = Math.max(0, minutesBetween(dutyStart, entry.inTime));

      if (basis === 'hourly' && !entry.outTime) incomplete = true;
      if (basis === 'per_shift' && (entry.shiftCount == null)) incomplete = true;
    }

    return { ...entry, lateMinutes, incomplete };
  });
}
