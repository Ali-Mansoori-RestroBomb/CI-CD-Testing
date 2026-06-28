/** Pure prep-time math — no I/O. */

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
  lines.forEach((it, i) => {
    const perUnit = (actualSec * (weights[i] / total)) / it.quantity;
    const key = String(it.menuItemId);
    out.set(key, out.has(key) ? (out.get(key) + perUnit) / 2 : perUnit);
  });
  return out;
}

export function etaConfidence(minSampleCount) {
  if (minSampleCount <= 0) return 'insufficient_data';
  if (minSampleCount < 3) return 'low';
  if (minSampleCount < 10) return 'medium';
  return 'high';
}
