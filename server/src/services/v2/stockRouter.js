import { applyOrderStock, restoreOrderStock } from './orderStock.service.js';
import { deductRecipeStock, restoreRecipeStock } from '../inventory.service.js';
import { deductPackaging, restorePackaging } from '../packaging.service.js';
import { isInventoryV2, __clearFlagCache } from './inventoryFlag.js';

/**
 * The seam between the legacy deduction engine and the v2 one.
 *
 * Every order call site talks to this, so the wiring is rewritten once while
 * an outlet's behaviour changes only when someone deliberately sets
 * flags.inventoryV2 for it. With the flag off — which is everywhere, today —
 * the legacy path runs exactly as before.
 *
 * The flag read itself now lives in ./inventoryFlag.js so the availability
 * writer can share this cache without importing the router (which would close
 * an import cycle through the ledger). Re-exported here because every existing
 * caller and test reaches it through this module.
 */

export { isInventoryV2, __clearFlagCache };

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
