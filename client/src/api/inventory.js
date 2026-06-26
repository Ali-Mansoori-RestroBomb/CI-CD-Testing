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

/**
 * POST /restaurants/:rid/inventory/items/:id/produce
 * Produce N batches of a Made item, consuming components and incrementing
 * the made item's stock via stockMutator (StockLog type=production).
 *
 * @param {string} rid  - restaurant ID
 * @param {string} id   - ingredient _id (must be kind:'made')
 * @param {{ batches: number }} body
 */
export const produceBatch = (rid, id, body) =>
  axios.post(`/restaurants/${rid}/inventory/items/${id}/produce`, body);
