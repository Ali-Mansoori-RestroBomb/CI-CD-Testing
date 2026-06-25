/**
 * Shared inventory API module.
 * Re-exports all unifiedInventory helpers so job screens import from one place,
 * and adds getDashboard for the InventoryHome summary counts.
 */
import axios from './axiosInstance.js';
export {
  getUnifiedInventory,
  adjustIngredientStock,
  acceptSuggestedPar,
  acceptAllSuggestedPars,
} from './unifiedInventory.js';

/**
 * GET /restaurants/:rid/inventory/dashboard
 * Returns { totalIngredients, lowStockCount, totalStockValue }
 */
export const getDashboard = (rid) =>
  axios.get(`/restaurants/${rid}/inventory/dashboard`);
