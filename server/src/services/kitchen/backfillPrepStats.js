/**
 * Feed historical completed orders into a prep-stats recorder to warm KitchenStat.
 * Pure orchestration — the caller injects `record` (e.g. prepStats.recordOrderCompletion)
 * and `seedSecFor` (menu prep-time seed). Skips orders without a usable preparing→ready span.
 *
 * @param {object}   args
 * @param {string}   args.restaurantId
 * @param {object[]} args.orders        completed orders with preparingAt + readyAt + items
 * @param {(id:string)=>number} args.seedSecFor  seconds-per-unit seed for a menu item
 * @param {(rid:string, order:object, actualSec:number, seedSecFor:Function)=>Promise} args.record
 * @returns {Promise<{recorded:number, skipped:number}>}
 */
export async function runBackfill({ restaurantId, orders, seedSecFor, record }) {
  let recorded = 0;
  let skipped = 0;
  for (const order of (orders || [])) {
    if (!order.preparingAt || !order.readyAt) { skipped++; continue; }
    const actualSec = (new Date(order.readyAt).getTime() - new Date(order.preparingAt).getTime()) / 1000;
    if (!(actualSec > 0)) { skipped++; continue; }
    await record(restaurantId, order, actualSec, seedSecFor);
    recorded++;
  }
  return { recorded, skipped };
}
