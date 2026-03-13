import express from 'express';
import { requireOwnerOrManager, requireOrdersTableMap } from '../middleware/auth.middleware.js';
import { requireActivePlan, requirePlanFeature } from '../middleware/planFeatures.js';
import { validateObjectId } from '../middleware/validateObjectId.js';
import * as menuController from '../controllers/menu.controller.js';

const router = express.Router();
router.use(validateObjectId('restaurantId', 'itemId'));

router.get('/:restaurantId/menu/categories', requireOwnerOrManager, requireActivePlan, menuController.listCategories);
router.get('/:restaurantId/menu/upsell-intelligence', requireOwnerOrManager, requireActivePlan, requirePlanFeature('upsell'), menuController.getUpsellIntelligence);
router.get('/:restaurantId/menu/intelligence', requireOwnerOrManager, requireActivePlan, requirePlanFeature('analytics'), menuController.getMenuIntelligence);
router.get('/:restaurantId/menu/items', requireOwnerOrManager, requireActivePlan, menuController.listItems);
router.get('/:restaurantId/menu/order-items', requireOrdersTableMap, requireActivePlan, menuController.listItems);
router.get('/:restaurantId/menu/order-categories', requireOrdersTableMap, requireActivePlan, menuController.listCategories);
router.get('/:restaurantId/menu/csv-template', requireOwnerOrManager, requireActivePlan, menuController.getCsvTemplate);
router.post('/:restaurantId/menu/items', requireOwnerOrManager, requireActivePlan, menuController.createItem);
router.post('/:restaurantId/menu/import-csv', requireOwnerOrManager, requireActivePlan, requirePlanFeature('csvImport'), menuController.importCsv);
router.post('/:restaurantId/menu/sync-zomato', requireOwnerOrManager, requireActivePlan, menuController.syncZomato);
router.patch('/:restaurantId/menu/items/:itemId', requireOwnerOrManager, requireActivePlan, menuController.updateItem);
router.delete('/:restaurantId/menu/items/:itemId', requireOwnerOrManager, requireActivePlan, menuController.deleteItem);
router.post('/:restaurantId/menu/reset-stock', requireOwnerOrManager, requireActivePlan, menuController.resetAllStock);

export default router;
