/**
 * restockStatus — the ONE rule for "does this ingredient need restocking".
 *
 * BUG-014: the Restock tile badge (GET /inventory/dashboard lowStockCount), the
 * Restock page list, and the All Stock OUT/LOW badges each had their own rule:
 *   - dashboard: `currentStock <= minimumStock && minimumStock > 0` — counted
 *     items sitting exactly AT par (not low anywhere else) and never counted an
 *     OUT item with no par set; it also queried `isActive: true` while the
 *     lists use `isActive: { $ne: false }`.
 *   - Restock page: OUT only when `currentStock === 0`, so stock driven
 *     negative by sales vanished from the list while All Stock showed it OUT.
 * So as items ran out the tile count and the list drifted apart.
 *
 * Mirrored on the client in client/src/pages/owner/inventory/stockStatus.js —
 * change the two together.
 *
 *   'out' — currentStock <= 0 (regardless of par)
 *   'low' — currentStock below the reorder level, where the reorder level is
 *           the owner's par (minimumStock) or, when no par is set, the Brain's
 *           suggestedMinimumStock
 *   null  — fine
 */
export function reorderLevel(item) {
  const par = Number(item?.minimumStock) || 0;
  if (par > 0) return par;
  const suggested = Number(item?.suggestedMinimumStock) || 0;
  return suggested > 0 ? suggested : 0;
}

export function restockStatus(item) {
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

export function needsRestock(item) {
  return restockStatus(item) !== null;
}
