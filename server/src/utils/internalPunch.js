import Recipe from '../models/Recipe.js';

/**
 * Snapshot the retail (menu) and cost (COGS) value of a bogus/internal punch's items.
 * menuValue = Σ price×qty; costValue = Σ Recipe.calculatedCost×qty (0 when no recipe).
 */
export async function computeInternalValues(orderItems, restaurantId) {
  let menuValue = 0;
  const ids = [];
  for (const oi of orderItems || []) {
    const qty = Number(oi.quantity) || 1;
    menuValue += (Number(oi.price) || 0) * qty;
    if (oi.menuItemId) ids.push(oi.menuItemId);
  }
  let costValue = 0;
  if (ids.length) {
    const recipes = await Recipe.find({ restaurantId, menuItemId: { $in: ids } }).select('menuItemId calculatedCost').lean();
    const costMap = new Map(recipes.map((r) => [String(r.menuItemId), Number(r.calculatedCost) || 0]));
    for (const oi of orderItems || []) {
      const qty = Number(oi.quantity) || 1;
      costValue += (costMap.get(String(oi.menuItemId)) || 0) * qty;
    }
  }
  return { menuValue: Math.round(menuValue * 100) / 100, costValue: Math.round(costValue * 100) / 100 };
}
