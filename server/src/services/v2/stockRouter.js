import Restaurant from '../../models/Restaurant.js';
import { applyOrderStock, restoreOrderStock } from './orderStock.service.js';
import { deductRecipeStock, restoreRecipeStock } from '../inventory.service.js';
import { deductPackaging, restorePackaging } from '../packaging.service.js';

/**
 * The seam between the legacy deduction engine and the v2 one.
 *
 * Every order call site talks to this, so the wiring is rewritten once while
 * an outlet's behaviour changes only when someone deliberately sets
 * flags.inventoryV2 for it. With the flag off — which is everywhere, today —
 * the legacy path runs exactly as before.
 */

const CACHE_MS = 30_000;
const flagCache = new Map(); // restaurantId -> { value, at }

/** Test seam: drop the memoised flag answers. */
export function __clearFlagCache() {
  flagCache.clear();
}

/**
 * Is this outlet on inventory v2? Memoised for 30s — a punch resolves several
 * stock calls and must not re-query per call.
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
    console.error('[stockRouter] flag lookup failed, defaulting to legacy:', err.message);
    value = false;
  }
  flagCache.set(key, { value, at: Date.now() });
  return value;
}

/**
 * Deduct stock for an order through whichever engine this outlet is on.
 *
 * @param {object} order - the WHOLE order, so no context is lost
 * @param {string|ObjectId} restaurantId
 * @param {{ performedBy?: any, referenceType?: string, partial?: boolean }} meta
 *   `partial: true` says `order` covers only PART of a bill — a Flash POS round,
 *   an Edit-panel qty bump, an added line. Both engines then leave the
 *   once-per-bill work alone: legacy skips its packaging pipeline, and v2 skips
 *   the `bill` and `order_type` rule scopes. "One box per bill" means one box per
 *   BILL, so a token that runs to four rounds must buy one box, not four — and on
 *   legacy, charging one at all would be a side effect punch never had. The whole
 *   bill is owned by the punch, which passes no flag. Mirrors the same option on
 *   routeOrderRestore.
 *   `referenceType` is honoured by the v2 engine only — the legacy pipelines
 *   hard-code their own ledger reference and take no such option.
 * @returns {Promise<{ engine: 'v2'|'legacy' }>}
 */
export async function routeOrderDeduction(order, restaurantId, meta = {}) {
  if (await isInventoryV2(restaurantId)) {
    await applyOrderStock(order, restaurantId, { ...meta, includeOrderScopes: meta.partial !== true });
    return { engine: 'v2' };
  }
  // Legacy: recipes and packaging are two separate pipelines.
  await deductRecipeStock(order.items, restaurantId, { orderId: order._id, performedBy: meta.performedBy });
  if (meta.partial !== true) {
    await deductPackaging(order, restaurantId, { performedBy: meta.performedBy });
  }
  return { engine: 'legacy' };
}

/**
 * Give stock back for an order through whichever engine this outlet is on.
 *
 * @param {object} order - the WHOLE order
 * @param {string|ObjectId} restaurantId
 * @param {{ performedBy?: any, referenceType?: string, partial?: boolean }} meta
 *   `partial: true` says `order` is only part of a bill — a per-item void, a
 *   decrement, a line dropped in the Edit panel. The bill itself still exists, so
 *   neither engine gives the once-per-bill work back: legacy skips its packaging
 *   restore (as it always did for a per-item void) and v2 skips the `bill` and
 *   `order_type` rule scopes. Handing one bag back per voided line is the same
 *   double count as buying one per round, in reverse. Only a whole-order restore
 *   — a cancel — passes no flag and gives everything back.
 *   `referenceType` is honoured by the v2 engine only — the legacy pipelines
 *   hard-code their own ledger reference and take no such option.
 * @returns {Promise<{ engine: 'v2'|'legacy' }>}
 */
export async function routeOrderRestore(order, restaurantId, meta = {}) {
  if (await isInventoryV2(restaurantId)) {
    await restoreOrderStock(order, restaurantId, { ...meta, includeOrderScopes: meta.partial !== true });
    return { engine: 'v2' };
  }
  await restoreRecipeStock(order.items, restaurantId, { orderId: order._id, performedBy: meta.performedBy });
  if (meta.partial !== true) {
    await restorePackaging(order, restaurantId, { performedBy: meta.performedBy });
  }
  return { engine: 'legacy' };
}
