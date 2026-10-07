import { dishCostMap } from '../services/dishCostMap.js';

/**
 * Snapshot the retail (menu) and cost (COGS) value of a bogus/internal punch's items.
 * menuValue = Σ price×qty; costValue = Σ dish cost × qty (dishCostMap; 0 when no recipe).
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
    const costs = await dishCostMap(restaurantId, { menuItemIds: ids.map(String) });
    const costMap = new Map(Object.entries(costs));
    for (const oi of orderItems || []) {
      const qty = Number(oi.quantity) || 1;
      costValue += (costMap.get(String(oi.menuItemId)) || 0) * qty;
    }
  }
  return { menuValue: Math.round(menuValue * 100) / 100, costValue: Math.round(costValue * 100) / 100 };
}
