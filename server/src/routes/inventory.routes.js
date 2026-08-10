import express from 'express';
import { requireInventoryUnlock } from '../middleware/inventoryLock.middleware.js';
import { requireInventoryAccess, requireOwner } from '../middleware/auth.middleware.js';
import { requireActivePlan, requirePlanFeature } from '../middleware/planFeatures.js';
import { validateObjectId } from '../middleware/validateObjectId.js';
import * as inv from '../controllers/inventory.controller.js';
import * as dailyStock from '../controllers/dailyStock.controller.js';
import * as inventoryAlert from '../controllers/inventoryAlert.controller.js';
import * as packagingRule from '../controllers/packagingRule.controller.js';
import v2StockRouter from './v2/stock.routes.js';

const router = express.Router();

/**
 * Inventory password gate (#5) — DENY BY DEFAULT.
 *
 * Every mutating inventory route requires an unlock when the outlet has the lock
 * enabled. This is a blanket rule rather than a per-route opt-in because the
 * first attempt used a hand-written list of paths and missed 29 routes —
 * including the daily-stock endpoints the stock-take and add-stock screens
 * actually call, which is the whole feature. A route added tomorrow is covered
 * automatically; one that should be exempt has to say so explicitly below.
 *
 * Exempt: alert workflow (dismiss / mark-acted / create-deal / WhatsApp). Those
 * act on notifications, not stock, and gating them would make simply clearing an
 * alert demand a password.
 */
const UNLOCK_EXEMPT = [/^\/[^/]+\/inventory\/alerts\//];
const MUTATING = new Set(['POST', 'PATCH', 'PUT', 'DELETE']);

router.use((req, res, next) => {
  if (!MUTATING.has(req.method)) return next();
  if (UNLOCK_EXEMPT.some((rx) => rx.test(req.path))) return next();
  return requireInventoryUnlock(req, res, next);
});
router.use(validateObjectId('restaurantId'));

// Inventory v2 (spec §5). Mounted here rather than in app.js so it inherits the
// password-unlock gate and :restaurantId validation above. Every route inside is
// additionally gated on flags.inventoryV2, which is false on every outlet today.
router.use('/:restaurantId/inventory/v2', v2StockRouter);

const requireInventory = requirePlanFeature('inventory');

// Stock dashboard
router.get('/:restaurantId/inventory/dashboard', requireInventoryAccess, requireActivePlan, requireInventory, inv.stockDashboard);
router.get('/:restaurantId/inventory/stock-report', requireInventoryAccess, requireActivePlan, requireInventory, inv.stockReport);
router.post('/:restaurantId/inventory/stock-take', requireInventoryAccess, requireActivePlan, requireInventory, inv.stockTake);

// Ingredients
router.get('/:restaurantId/inventory/ingredients', requireInventoryAccess, requireActivePlan, requireInventory, inv.listIngredients);
router.post('/:restaurantId/inventory/ingredients', requireInventoryAccess, requireActivePlan, requireInventory, inv.createIngredient);
router.patch('/:restaurantId/inventory/ingredients/:ingredientId', requireInventoryAccess, requireActivePlan, requireInventory, inv.updateIngredient);
router.delete('/:restaurantId/inventory/ingredients/:ingredientId', requireInventoryAccess, requireActivePlan, requireInventory, inv.deleteIngredient);

// Suggested par (Phase C) — Growth+ gated via brainSuggestedPar.
const requireSuggestedPar = requirePlanFeature('brainSuggestedPar');
router.post(
  '/:restaurantId/inventory/ingredients/:ingredientId/accept-suggested-par',
  requireInventoryAccess,
  requireActivePlan,
  requireInventory,
  requireSuggestedPar,
  inv.acceptSuggestedPar
);
router.post(
  '/:restaurantId/inventory/accept-all-suggested-pars',
  requireInventoryAccess,
  requireActivePlan,
  requireInventory,
  requireSuggestedPar,
  inv.acceptAllSuggestedPars
);

// Suppliers
router.get('/:restaurantId/inventory/suppliers', requireInventoryAccess, requireActivePlan, requireInventory, inv.listSuppliers);
router.post('/:restaurantId/inventory/suppliers', requireInventoryAccess, requireActivePlan, requireInventory, inv.createSupplier);
router.patch('/:restaurantId/inventory/suppliers/:supplierId', requireInventoryAccess, requireActivePlan, requireInventory, inv.updateSupplier);
router.delete('/:restaurantId/inventory/suppliers/:supplierId', requireInventoryAccess, requireActivePlan, requireInventory, inv.deleteSupplier);

// Recipes
router.get('/:restaurantId/inventory/recipes', requireInventoryAccess, requireActivePlan, requireInventory, inv.listRecipes);
router.post('/:restaurantId/inventory/recipes', requireInventoryAccess, requireActivePlan, requireInventory, inv.upsertRecipe);
router.get('/:restaurantId/inventory/recipes/:recipeId', requireInventoryAccess, requireActivePlan, requireInventory, inv.getRecipe);
router.put('/:restaurantId/inventory/recipes/:recipeId', requireInventoryAccess, requireActivePlan, requireInventory, inv.updateRecipe);
router.delete('/:restaurantId/inventory/recipes/:recipeId', requireInventoryAccess, requireActivePlan, requireInventory, inv.deleteRecipe);

// Preparations (modifier add-ons inventory)
router.get('/:restaurantId/inventory/preparations', requireInventoryAccess, requireActivePlan, requireInventory, inv.listPreparations);
router.post('/:restaurantId/inventory/preparations', requireInventoryAccess, requireActivePlan, requireInventory, inv.createPreparation);
router.patch(
  '/:restaurantId/inventory/preparations/:preparationId',
  validateObjectId('preparationId'),
  requireInventoryAccess,
  requireActivePlan,
  requireInventory,
  inv.updatePreparation
);
router.delete(
  '/:restaurantId/inventory/preparations/:preparationId',
  validateObjectId('preparationId'),
  requireInventoryAccess,
  requireActivePlan,
  requireInventory,
  inv.deletePreparation
);

// Purchase Orders
router.get('/:restaurantId/inventory/purchase-orders', requireInventoryAccess, requireActivePlan, requireInventory, inv.listPurchaseOrders);
router.post('/:restaurantId/inventory/purchase-orders', requireInventoryAccess, requireActivePlan, requireInventory, inv.createPurchaseOrder);
router.post('/:restaurantId/inventory/purchase-orders/:poId/receive', requireInventoryAccess, requireActivePlan, requireInventory, inv.receivePurchaseOrder);
router.patch('/:restaurantId/inventory/purchase-orders/:poId/status', requireInventoryAccess, requireActivePlan, requireInventory, inv.updatePOStatus);

// Quick Purchase (add stock directly as a purchase, no PO)
router.post('/:restaurantId/inventory/quick-purchase', requireInventoryAccess, requireActivePlan, requireInventory, inv.quickPurchase);

// Make-a-batch (production) — consume components, produce made ingredient
router.post('/:restaurantId/inventory/items/:id/produce', requireInventoryAccess, requireActivePlan, requireInventory, inv.produce);

// Waste Logs
router.get('/:restaurantId/inventory/waste', requireInventoryAccess, requireActivePlan, requireInventory, inv.listWasteLogs);
router.post('/:restaurantId/inventory/waste', requireInventoryAccess, requireActivePlan, requireInventory, inv.createWasteLog);

// Packaging Rules
router.get('/:restaurantId/inventory/packaging-rules', requireInventoryAccess, requireActivePlan, requireInventory, packagingRule.listPackagingRules);
router.post('/:restaurantId/inventory/packaging-rules', requireInventoryAccess, requireActivePlan, requireInventory, packagingRule.createPackagingRule);
router.patch('/:restaurantId/inventory/packaging-rules/:ruleId', requireInventoryAccess, requireActivePlan, requireInventory, packagingRule.updatePackagingRule);
router.delete('/:restaurantId/inventory/packaging-rules/:ruleId', requireInventoryAccess, requireActivePlan, requireInventory, packagingRule.deletePackagingRule);

// Ingredient Categories
router.get('/:restaurantId/inventory/categories', requireInventoryAccess, requireActivePlan, requireInventory, dailyStock.listCategories);
router.post('/:restaurantId/inventory/categories', requireInventoryAccess, requireActivePlan, requireInventory, dailyStock.createCategory);
router.patch('/:restaurantId/inventory/categories/:categoryId', requireInventoryAccess, requireActivePlan, requireInventory, dailyStock.updateCategory);
router.delete('/:restaurantId/inventory/categories/:categoryId', requireInventoryAccess, requireActivePlan, requireInventory, dailyStock.deleteCategory);

// Daily Stock
router.get('/:restaurantId/inventory/daily-stock/:date', requireInventoryAccess, requireActivePlan, requireInventory, dailyStock.getDailyStock);
router.patch('/:restaurantId/inventory/daily-stock/:date', requireInventoryAccess, requireActivePlan, requireInventory, dailyStock.patchDailyStock);
router.post('/:restaurantId/inventory/daily-stock/:date/submit', requireInventoryAccess, requireActivePlan, requireInventory, dailyStock.submitDailyStock);
router.post('/:restaurantId/inventory/daily-stock/:date/reopen', requireOwner, requireActivePlan, requireInventory, dailyStock.reopenDailyStock);

// Inventory Alerts
router.get('/:restaurantId/inventory/alerts', requireInventoryAccess, requireActivePlan, requireInventory, inventoryAlert.listAlerts);
router.post('/:restaurantId/inventory/alerts/:alertId/create-deal', validateObjectId('alertId'), requireInventoryAccess, requireActivePlan, requireInventory, inventoryAlert.createDeal);
router.post('/:restaurantId/inventory/alerts/:alertId/send-whatsapp', validateObjectId('alertId'), requireOwner, requireActivePlan, requireInventory, inventoryAlert.sendWhatsAppOffer);
router.post('/:restaurantId/inventory/alerts/:alertId/create-deal-and-whatsapp', validateObjectId('alertId'), requireOwner, requireActivePlan, requireInventory, inventoryAlert.createDealAndWhatsApp);
router.patch('/:restaurantId/inventory/alerts/:alertId/dismiss', validateObjectId('alertId'), requireInventoryAccess, requireActivePlan, requireInventory, inventoryAlert.dismissAlert);
router.patch('/:restaurantId/inventory/alerts/:alertId/mark-acted', validateObjectId('alertId'), requireInventoryAccess, requireActivePlan, requireInventory, inventoryAlert.markActed);

// Auto stock-link (base menu items): suggestions + link/unlink
router.get('/:restaurantId/inventory/stock-link-suggestions', requireInventoryAccess, requireActivePlan, requireInventory, inv.stockLinkSuggestions);
router.post('/:restaurantId/inventory/stock-links', requireInventoryAccess, requireActivePlan, requireInventory, inv.saveStockLinks);
router.delete('/:restaurantId/inventory/stock-links/:menuItemId', requireInventoryAccess, requireActivePlan, requireInventory, inv.removeStockLink);

// Auto stock-link (add-ons / modifier options): suggestions + label-scoped link/unlink
router.get('/:restaurantId/inventory/addon-link-suggestions', requireInventoryAccess, requireActivePlan, requireInventory, inv.addonLinkSuggestions);
router.post('/:restaurantId/inventory/addon-links', requireInventoryAccess, requireActivePlan, requireInventory, inv.saveAddonLinks);
router.delete('/:restaurantId/inventory/addon-links/:label', requireInventoryAccess, requireActivePlan, requireInventory, inv.removeAddonLink);

export default router;
