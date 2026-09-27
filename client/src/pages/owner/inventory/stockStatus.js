/**
 * stockStatus — the ONE rule for OUT / LOW across the inventory pages
 * (All Stock badges + filters + header count, Restock list).
 *
 * Mirrors server/src/utils/restockStatus.js, which drives the Restock tile's
 * count (GET /inventory/dashboard lowStockCount). Change the two together —
 * BUG-014 was these rules drifting apart, so the Restock count stopped matching
 * the items shown as out of stock.
 *
 *   'out' — currentStock <= 0 (regardless of par)
 *   'low' — below the reorder level: the owner's par (minimumStock) or, when no
 *           par is set, the Brain's suggestedMinimumStock
 *   null  — fine
 */
export function reorderLevel(item) {
  const par = Number(item?.minimumStock) || 0;
  if (par > 0) return par;
  const suggested = Number(item?.suggestedMinimumStock) || 0;
  return suggested > 0 ? suggested : 0;
}

export function stockStatus(item) {
  // No stock figure at all (e.g. a Preparation row — a recipe, not a stocked
  // item) is untracked, not out.
  if (item?.currentStock == null || item.currentStock === '') return null;
  const stock = Number(item.currentStock);
  if (!Number.isFinite(stock)) return null;
  if (stock <= 0) return 'out';
  const level = reorderLevel(item);
  if (level > 0 && stock < level) return 'low';
  return null;
}
