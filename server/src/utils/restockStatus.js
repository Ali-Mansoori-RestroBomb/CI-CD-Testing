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
 *   'low' — currentStock at or below par (minimumStock), when a par is set
 *   null  — fine
 *
 * Same definition as inventory v2 (feat/inventory-redesign,
 * server/src/controllers/v2/stock.controller.js stockStatus): a par of 0 means
 * "no par set", so such an item can be out but never low. The Brain's
 * suggestedMinimumStock is a suggestion to accept, not a reorder level — it
 * does not make an item low. Keep the two definitions identical so an outlet
 * moving to v2 sees the same counts.
 */

export function restockStatus(item) {
  // No stock figure at all (e.g. a Preparation row — a recipe, not a stocked
  // item) is untracked, not out.
  if (item?.currentStock == null || item.currentStock === '') return null;
  // Rounded to 3dp: stock writes leave float noise (2.0000000000000004), which
  // would put an item shown "2 kg · par 2" above par.
  const stock = Math.round(Number(item.currentStock) * 1000) / 1000;
  if (!Number.isFinite(stock)) return null;
  if (stock <= 0) return 'out';
  const par = Math.round((Number(item.minimumStock) || 0) * 1000) / 1000;
  if (par > 0 && stock <= par) return 'low';
  return null;
}

export function needsRestock(item) {
  return restockStatus(item) !== null;
}
