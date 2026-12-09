/** Pure prep-time math — no I/O. */

// Outlier guards so stale/abandoned historical orders don't poison the learned averages.
export const MAX_ORDER_PREP_SEC = 7200; // >2h preparing→ready = abandoned, not real prep; skip the sample
export const PER_UNIT_PREP_CAP = 1800;  // clamp any single-unit learned sample to <=30 min

/** Clamp a per-unit prep sample into a sane range (0, PER_UNIT_PREP_CAP]. */
export function clampPerUnitSec(sec) {
  const n = Number(sec);
  if (!(n > 0)) return 0;
  return Math.min(n, PER_UNIT_PREP_CAP);
}

export function updateRunningAvg(prevAvg, prevCount, sampleSec) {
  const n = prevCount + 1;
  return { avgPrepSec: (Number(prevAvg) * prevCount + Number(sampleSec)) / n, sampleCount: n };
}

/**
 * Split an order's actual prep seconds across its line items, weighted by each
 * line's seed estimate (seedSecFor(menuItemId) sec-per-unit × quantity), then
 * divide by quantity to get a per-UNIT sample. Returns Map<menuItemIdStr, sec>.
 * Lines without a menuItemId or with quantity <= 0 are skipped.
 */
export function distributeActualToItems(items, actualSec, seedSecFor) {
  const lines = (items || []).filter((it) => it.menuItemId != null && it.quantity > 0);
  const weights = lines.map((it) => Math.max(1, Number(seedSecFor(String(it.menuItemId))) || 0) * it.quantity);
  const total = weights.reduce((a, b) => a + b, 0) || 1;
  const out = new Map();
  const dupCount = new Map(); // running count per key for a correct incremental mean
  lines.forEach((it, i) => {
    const perUnit = (actualSec * (weights[i] / total)) / it.quantity;
    const key = String(it.menuItemId);
    if (out.has(key)) {
      const n = dupCount.get(key) + 1;
      out.set(key, (out.get(key) * (n - 1) + perUnit) / n);
      dupCount.set(key, n);
    } else {
      out.set(key, perUnit);
      dupCount.set(key, 1);
    }
  });
  return out;
}

export function etaConfidence(minSampleCount) {
  if (minSampleCount <= 0) return 'insufficient_data';
  if (minSampleCount < 3) return 'low';
  if (minSampleCount < 10) return 'medium';
  return 'high';
}
