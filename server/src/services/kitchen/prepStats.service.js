import { updateRunningAvg, distributeActualToItems, clampPerUnitSec, MAX_ORDER_PREP_SEC } from './prepMath.js';

/**
 * Injectable rolling prep-time stats with an in-memory per-process cache.
 * `load`/`persist` are the only I/O — provided real (Mongo) or fake (test).
 */
export function createPrepStats({ load, persist }) {
  const cache = new Map(); // ridStr -> Map<menuItemIdStr, {avgPrepSec, sampleCount}>

  function ensure(restaurantId) {
    const rid = String(restaurantId);
    if (!cache.has(rid)) {
      const p = load(rid);
      p.catch(() => cache.delete(rid)); // evict on failure so a transient error doesn't poison the slot
      cache.set(rid, p);
    }
    return cache.get(rid);
  }

  async function getPrepSecMap(restaurantId, fallbackSecFor) {
    const map = await ensure(restaurantId);
    return (menuItemId) => {
      const e = map.get(String(menuItemId));
      return e ? e.avgPrepSec : fallbackSecFor(menuItemId);
    };
  }

  async function getSampleCounts(restaurantId) {
    const map = await ensure(restaurantId);
    return (menuItemId) => {
      const e = map.get(String(menuItemId));
      return e ? e.sampleCount : 0;
    };
  }

  async function recordOrderCompletion(restaurantId, order, actualSec, seedSecFor) {
    // Skip non-positive and stale/abandoned orders (>2h preparing→ready is not real prep).
    if (!(actualSec > 0) || actualSec > MAX_ORDER_PREP_SEC) return;
    const rid = String(restaurantId);
    const map = await ensure(rid);
    const seed = (id) => {
      const e = map.get(String(id));
      return e ? e.avgPrepSec : seedSecFor(id);
    };
    const samples = distributeActualToItems(order.items, actualSec, seed);
    for (const [menuItemId, perUnit] of samples) {
      const clamped = clampPerUnitSec(perUnit);
      if (!(clamped > 0)) continue;
      const prev = map.get(menuItemId) || { avgPrepSec: clamped, sampleCount: 0 };
      const next = updateRunningAvg(prev.avgPrepSec, prev.sampleCount, clamped);
      map.set(menuItemId, next);
      await persist(rid, menuItemId, next);
    }
  }

  return { getPrepSecMap, getSampleCounts, recordOrderCompletion };
}
