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

/** Suppliers (used as the "vendor" list on expenses). */
export const listSuppliers = (rid) => axios.get(`/restaurants/${rid}/inventory/suppliers`);
export const createSupplier = (rid, body) => axios.post(`/restaurants/${rid}/inventory/suppliers`, body);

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

/* ─── Packaging rules ─────────────────────────────────────────────────────── */

/**
 * GET /restaurants/:rid/inventory/packaging-rules
 * Returns array of PackagingRule documents.
 */
export const listPackagingRules = (rid) =>
  axios.get(`/restaurants/${rid}/inventory/packaging-rules`);

/**
 * POST /restaurants/:rid/inventory/packaging-rules
 * Body: { name, scope, match?, items:[{ ingredientId, quantity }], active? }
 */
export const createPackagingRule = (rid, body) =>
  axios.post(`/restaurants/${rid}/inventory/packaging-rules`, body);

/**
 * PATCH /restaurants/:rid/inventory/packaging-rules/:id
 * Partial update — e.g. { active: false }
 */
export const updatePackagingRule = (rid, id, body) =>
  axios.patch(`/restaurants/${rid}/inventory/packaging-rules/${id}`, body);

/**
 * DELETE /restaurants/:rid/inventory/packaging-rules/:id
 */
export const deletePackagingRule = (rid, id) =>
  axios.delete(`/restaurants/${rid}/inventory/packaging-rules/${id}`);

// ── Auto stock-link (base menu items) ─────────────────────────────────────────
export const getStockLinkSuggestions = (rid) =>
  axios.get(`/restaurants/${rid}/inventory/stock-link-suggestions`);
export const saveStockLinks = (rid, links) =>
  axios.post(`/restaurants/${rid}/inventory/stock-links`, { links });
export const removeStockLink = (rid, menuItemId) =>
  axios.delete(`/restaurants/${rid}/inventory/stock-links/${menuItemId}`);

// ── Auto stock-link (add-ons / modifier options) ──────────────────────────────
export const getAddonLinkSuggestions = (rid) =>
  axios.get(`/restaurants/${rid}/inventory/addon-link-suggestions`);
export const saveAddonLinks = (rid, links) =>
  axios.post(`/restaurants/${rid}/inventory/addon-links`, { links });
export const removeAddonLink = (rid, label) =>
  axios.delete(`/restaurants/${rid}/inventory/addon-links/${encodeURIComponent(label)}`);
