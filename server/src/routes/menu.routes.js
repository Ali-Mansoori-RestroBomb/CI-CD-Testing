import express from 'express';
import Restaurant from '../models/Restaurant.js';
import { requireOwnerOrManager, requireOrdersTableMap, requirePosPunch } from '../middleware/auth.middleware.js';
import { requireActivePlan, requirePlanFeature } from '../middleware/planFeatures.js';
import { validateObjectId } from '../middleware/validateObjectId.js';
import * as menuController from '../controllers/menu.controller.js';
import * as menuAvailabilityController from '../controllers/menuAvailability.controller.js';

const router = express.Router();
router.use(validateObjectId('restaurantId', 'itemId'));

async function allowOnboardingCsvImport(req, res, next) {
  try {
    const restaurant = await Restaurant.findById(req.user.restaurantId).select('onboarding.phase').lean();
    if (!restaurant || restaurant.onboarding?.phase === 'live') {
      return res.status(403).json({
        error: 'Onboarding import only available before Go Live. Use the regular import endpoint.',
      });
    }
    next();
  } catch (err) {
    next(err);
  }
}

router.post(
  '/:restaurantId/menu/onboarding-import-csv',
  requireOwnerOrManager,
  allowOnboardingCsvImport,
  menuController.importCsv
);

router.get('/:restaurantId/menu/categories', requireOwnerOrManager, requireActivePlan, menuController.listCategories);
router.put('/:restaurantId/menu/category-icon', requireOwnerOrManager, requireActivePlan, menuController.setCategoryIcon);
router.get('/:restaurantId/menu/upsell-intelligence', requireOwnerOrManager, requireActivePlan, requirePlanFeature('upsell'), menuController.getUpsellIntelligence);
router.get('/:restaurantId/menu/intelligence', requireOwnerOrManager, requireActivePlan, requirePlanFeature('analytics'), menuController.getMenuIntelligence);
router.post('/:restaurantId/menu/intelligence/pairing', requireOwnerOrManager, requireActivePlan, requirePlanFeature('analytics'), menuController.applyMenuPairing);
router.get('/:restaurantId/menu/items', requireOwnerOrManager, requireActivePlan, menuController.listItems);
router.get('/:restaurantId/menu/order-items', requirePosPunch, requireActivePlan, menuController.listItems);
router.get('/:restaurantId/menu/order-categories', requirePosPunch, requireActivePlan, menuController.listCategories);
router.get('/:restaurantId/menu/csv-template', requireOwnerOrManager, requireActivePlan, menuController.getCsvTemplate);
router.post('/:restaurantId/menu/items', requireOwnerOrManager, requireActivePlan, menuController.createItem);
router.post('/:restaurantId/menu/import-csv', requireOwnerOrManager, requireActivePlan, requirePlanFeature('csvImport'), menuController.importCsv);
router.post('/:restaurantId/menu/sync-zomato', requireOwnerOrManager, requireActivePlan, menuController.syncZomato);
router.patch('/:restaurantId/menu/items/:itemId', requireOwnerOrManager, requireActivePlan, menuController.updateItem);
router.delete('/:restaurantId/menu/items/:itemId', requireOwnerOrManager, requireActivePlan, menuController.deleteItem);
router.post('/:restaurantId/menu/reset-stock', requireOwnerOrManager, requireActivePlan, menuController.resetAllStock);
router.patch('/:restaurantId/menu/bulk-external-ids', requireOwnerOrManager, requireActivePlan, menuController.bulkSetExternalIds);

router.post(
  '/:restaurantId/menu/items/:itemId/availability',
  requireOwnerOrManager,
  requireActivePlan,
  menuAvailabilityController.setAvailability
);
router.post(
  '/:restaurantId/menu/items/:itemId/availability/reset',
  requireOwnerOrManager,
  requireActivePlan,
  menuAvailabilityController.resetAvailability
);

export default router;
