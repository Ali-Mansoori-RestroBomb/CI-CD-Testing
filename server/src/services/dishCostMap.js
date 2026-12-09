import Recipe from '../models/Recipe.js';
import { isInventoryV2 } from './v2/inventoryFlag.js';
import { dishCosts } from './v2/dishCost.js';

/**
 * menuItemId → cost of one portion, for whichever inventory this outlet runs.
 * The single place dish-margin readers get a cost from (analytics, bogus-punch
 * valuation, weekly digest). Legacy keeps Recipe.calculatedCost exactly as before.
 */
export async function dishCostMap(restaurantId, { menuItemIds } = {}) {
  if (await isInventoryV2(restaurantId)) {
    const costs = await dishCosts(restaurantId, { menuItemIds });
    return Object.fromEntries([...costs].map(([id, v]) => [id, v.cost]));
  }
  const q = { restaurantId };
  if (menuItemIds) q.menuItemId = { $in: menuItemIds };
  const recipes = await Recipe.find(q).select('menuItemId calculatedCost').lean();
  return Object.fromEntries(recipes.filter((r) => r.menuItemId).map((r) => [String(r.menuItemId), Number(r.calculatedCost) || 0]));
}
