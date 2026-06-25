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

/**
 * POST /restaurants/:rid/inventory/quick-purchase
 * Adds stock to a single ingredient as a purchase (no PO required).
 * Writes a StockLog type=purchase; optionally updates costPerUnit + supplierId.
 */
export const quickPurchaseStock = (rid, body) =>
  axios.post(`/restaurants/${rid}/inventory/quick-purchase`, body);
