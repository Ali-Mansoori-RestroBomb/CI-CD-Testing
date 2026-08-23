/**
 * Turn the engine's single-number wait estimate into an honest range for the guest.
 *
 * `computeWaitEstimatesSmart` returns an average, not a promise — printing "62 min"
 * on a phone claims a precision we do not have, and a guest who is seated at 71
 * minutes reads that as a broken commitment. A band is both truer and quotable:
 * staff keep seeing the exact number on the dashboard, guests see "55-70 min".
 *
 * Rules:
 *  - band is ~15% either side of the estimate, so it widens as the wait grows
 *  - bounds snap to 5-minute steps, because nobody quotes "53-71 min"
 *  - the band is never narrower than 5 minutes
 *  - the true estimate always falls inside the band (asserted in the tests)
 *  - under 5 minutes gets no range at all, and 0 says the spot is ready
 */

const STEP = 5;
const SPREAD = 0.15;
const MIN_BAND = 5;

const floorStep = (n) => Math.floor(n / STEP) * STEP;
const ceilStep = (n) => Math.ceil(n / STEP) * STEP;
const roundStep = (n) => Math.round(n / STEP) * STEP;

export function waitRange(estimateMinutes) {
  const est = Number(estimateMinutes);
  if (!Number.isFinite(est) || est <= 0) {
    return { low: 0, high: 0, label: 'ready now' };
  }
  if (est < STEP) {
    return { low: 0, high: STEP, label: `under ${STEP} min` };
  }

  // Round the band to the nearest step so 17 reads 15-20 rather than 10-20, but clamp
  // against the estimate's own step: at short waits 15% is under half a step, and
  // rounding alone can lift `low` above the estimate it is supposed to contain.
  const spread = est * SPREAD;
  let low = Math.min(roundStep(est - spread), floorStep(est));
  let high = Math.max(roundStep(est + spread), ceilStep(est));

  // Snapping can leave the two bounds on the same step for short waits.
  if (high - low < MIN_BAND) high = low + MIN_BAND;

  return { low, high, label: `${low}-${high} min` };
}

export default waitRange;
