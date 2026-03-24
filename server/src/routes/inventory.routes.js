import express from 'express';
import { requireOwnerOrManager } from '../middleware/auth.middleware.js';
import { requireActivePlan, requirePlanFeature } from '../middleware/planFeatures.js';
import { validateObjectId } from '../middleware/validateObjectId.js';
import * as inv from '../controllers/inventory.controller.js';

const router = express.Router();
router.use(validateObjectId('restaurantId'));

const requireInventory = requirePlanFeature('inventory');

// Stock dashboard
router.get('/:restaurantId/inventory/dashboard', requireOwnerOrManager, requireActivePlan, requireInventory, inv.stockDashboard);
router.get('/:restaurantId/inventory/stock-report', requireOwnerOrManager, requireActivePlan, requireInventory, inv.stockReport);
router.post('/:restaurantId/inventory/stock-take', requireOwnerOrManager, requireActivePlan, requireInventory, inv.stockTake);

// Ingredients
router.get('/:restaurantId/inventory/ingredients', requireOwnerOrManager, requireActivePlan, requireInventory, inv.listIngredients);
router.post('/:restaurantId/inventory/ingredients', requireOwnerOrManager, requireActivePlan, requireInventory, inv.createIngredient);
router.patch('/:restaurantId/inventory/ingredients/:ingredientId', requireOwnerOrManager, requireActivePlan, requireInventory, inv.updateIngredient);
router.delete('/:restaurantId/inventory/ingredients/:ingredientId', requireOwnerOrManager, requireActivePlan, requireInventory, inv.deleteIngredient);

// Suppliers
router.get('/:restaurantId/inventory/suppliers', requireOwnerOrManager, requireActivePlan, requireInventory, inv.listSuppliers);
router.post('/:restaurantId/inventory/suppliers', requireOwnerOrManager, requireActivePlan, requireInventory, inv.createSupplier);
router.patch('/:restaurantId/inventory/suppliers/:supplierId', requireOwnerOrManager, requireActivePlan, requireInventory, inv.updateSupplier);
router.delete('/:restaurantId/inventory/suppliers/:supplierId', requireOwnerOrManager, requireActivePlan, requireInventory, inv.deleteSupplier);

// Recipes
router.get('/:restaurantId/inventory/recipes', requireOwnerOrManager, requireActivePlan, requireInventory, inv.listRecipes);
router.post('/:restaurantId/inventory/recipes', requireOwnerOrManager, requireActivePlan, requireInventory, inv.upsertRecipe);
router.get('/:restaurantId/inventory/recipes/:recipeId', requireOwnerOrManager, requireActivePlan, requireInventory, inv.getRecipe);
router.put('/:restaurantId/inventory/recipes/:recipeId', requireOwnerOrManager, requireActivePlan, requireInventory, inv.updateRecipe);
router.delete('/:restaurantId/inventory/recipes/:recipeId', requireOwnerOrManager, requireActivePlan, requireInventory, inv.deleteRecipe);

// Preparations (modifier add-ons inventory)
router.get('/:restaurantId/inventory/preparations', requireOwnerOrManager, requireActivePlan, requireInventory, inv.listPreparations);
router.post('/:restaurantId/inventory/preparations', requireOwnerOrManager, requireActivePlan, requireInventory, inv.createPreparation);
router.patch(
  '/:restaurantId/inventory/preparations/:preparationId',
  validateObjectId('preparationId'),
  requireOwnerOrManager,
  requireActivePlan,
  requireInventory,
  inv.updatePreparation
);
router.delete(
  '/:restaurantId/inventory/preparations/:preparationId',
  validateObjectId('preparationId'),
  requireOwnerOrManager,
  requireActivePlan,
  requireInventory,
  inv.deletePreparation
);

// Purchase Orders
router.get('/:restaurantId/inventory/purchase-orders', requireOwnerOrManager, requireActivePlan, requireInventory, inv.listPurchaseOrders);
router.post('/:restaurantId/inventory/purchase-orders', requireOwnerOrManager, requireActivePlan, requireInventory, inv.createPurchaseOrder);
router.post('/:restaurantId/inventory/purchase-orders/:poId/receive', requireOwnerOrManager, requireActivePlan, requireInventory, inv.receivePurchaseOrder);
router.patch('/:restaurantId/inventory/purchase-orders/:poId/status', requireOwnerOrManager, requireActivePlan, requireInventory, inv.updatePOStatus);

// Waste Logs
router.get('/:restaurantId/inventory/waste', requireOwnerOrManager, requireActivePlan, requireInventory, inv.listWasteLogs);
router.post('/:restaurantId/inventory/waste', requireOwnerOrManager, requireActivePlan, requireInventory, inv.createWasteLog);

export default router;
