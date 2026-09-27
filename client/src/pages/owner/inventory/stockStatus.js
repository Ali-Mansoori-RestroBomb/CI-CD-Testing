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
 *   'low' — at or below par (minimumStock), when a par is set
 *   null  — fine
 *
 * Same definition as inventory v2's stockStatus (server/src/controllers/v2/
 * stock.controller.js on feat/inventory-redesign) — keep them identical.
 */

export function stockStatus(item) {
  // No stock figure at all (e.g. a Preparation row — a recipe, not a stocked
  // item) is untracked, not out.
  if (item?.currentStock == null || item.currentStock === '') return null;
  const stock = Number(item.currentStock);
  if (!Number.isFinite(stock)) return null;
  if (stock <= 0) return 'out';
  const par = Number(item.minimumStock) || 0;
  if (par > 0 && stock <= par) return 'low';
  return null;
}
