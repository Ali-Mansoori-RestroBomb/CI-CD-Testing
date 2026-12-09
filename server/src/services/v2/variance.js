/**
 * Variance as a percentage, with bands — spec §4.1.
 *
 * Replaces the legacy register's 0.01 ABSOLUTE tolerance, which on a kg item
 * demanded an explanation for ten grams on every line every day, and is the
 * single largest reason that feature went unused.
 *
 * Pure: no I/O, no database. Slice 6's reports reuse it.
 */

/** Under this, green. At or above, amber. Spec §4.1. */
export const AMBER_AT = 3;
/** At or above this, red. Spec §4.1. */
export const RED_AT = 5;

const round3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000;

/**
 * @param {number|null} variancePercent - null when theoretical usage was zero
 * @param {number} variance - the signed absolute variance, used when percent is null
 * @returns {'green'|'amber'|'red'}
 */
export function bandFor(variancePercent, variance) {
  if (variancePercent === null || variancePercent === undefined) {
    // No theoretical usage to divide by. A zero variance is genuinely fine;
    // anything else is stock that moved with nothing to account for it, which
    // is the strongest signal this register produces — never dilute it to green
    // merely because a percentage cannot be formed.
    return round3(variance) === 0 ? 'green' : 'red';
  }
  const magnitude = Math.abs(variancePercent);
  if (magnitude >= RED_AT) return 'red';
  if (magnitude >= AMBER_AT) return 'amber';
  return 'green';
}

/** A reason is demanded only on amber and red — spec §4.1. */
export function requiresReason(band) {
  return band === 'amber' || band === 'red';
}

/**
 * theoretical usage = what the recipes say was consumed
 * actual usage      = opening + purchases − counted
 * variance          = actual − theoretical
 *
 * The band is taken on the MAGNITUDE: consuming less than the recipes predict
 * is as much a signal as consuming more — it usually means an unrecorded
 * delivery or a miscount, not good news.
 *
 * @param {{opening:number, purchases:number, theoretical:number, counted:number|null}} input
 * @returns {{actualUsage:number|null, variance:number|null, variancePercent:number|null, band:string|null}}
 */
export function computeVariance({ opening, purchases, theoretical, counted }) {
  if (counted === null || counted === undefined || !Number.isFinite(Number(counted))) {
    return { actualUsage: null, variance: null, variancePercent: null, band: null };
  }

  const theo = round3(theoretical);
  const actualUsage = round3(Number(opening) + Number(purchases) - Number(counted));
  const variance = round3(actualUsage - theo);
  const variancePercent = theo === 0 ? null : round3((variance / theo) * 100);

  return { actualUsage, variance, variancePercent, band: bandFor(variancePercent, variance) };
}
