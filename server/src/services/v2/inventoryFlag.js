import Restaurant from '../../models/Restaurant.js';

/**
 * "Is this outlet on inventory v2?", and nothing else.
 *
 * Lives in its own module because two independent seams need the answer:
 * stockRouter, choosing an engine for an order, and recomputeAvailability,
 * refusing to touch a menu that legacy still owns. Importing stockRouter from
 * inside the ledger would close a cycle (router → orderStock → ledger → router)
 * and drag the legacy inventory and packaging services into every ledger
 * import; keeping a second cache would be the duplication this slice exists to
 * remove. One module, one cache, one answer.
 */

const CACHE_MS = 30_000;
const flagCache = new Map(); // restaurantId -> { value, at }

/** Test seam: drop the memoised flag answers. */
export function __clearFlagCache() {
  flagCache.clear();
}

/**
 * Memoised for 30s — a punch resolves several stock calls and must not
 * re-query per call.
 *
 * @param {string|ObjectId} restaurantId
 * @returns {Promise<boolean>}
 */
export async function isInventoryV2(restaurantId) {
  const key = String(restaurantId);
  const hit = flagCache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;

  let value = false;
  try {
    const r = await Restaurant.findById(restaurantId).select('flags.inventoryV2').lean();
    value = r?.flags?.inventoryV2 === true;
  } catch (err) {
    // A lookup failure must not take the punch down; legacy is the safe default.
    console.error('[inventoryFlag] flag lookup failed, defaulting to legacy:', err.message);
    value = false;
  }
  flagCache.set(key, { value, at: Date.now() });
  return value;
}
