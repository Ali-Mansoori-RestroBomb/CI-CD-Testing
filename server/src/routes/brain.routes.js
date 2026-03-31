import express from 'express';
import { requireOwner, requireOwnerOrManager } from '../middleware/auth.middleware.js';
import { requireActivePlan, requirePlanFeature } from '../middleware/planFeatures.js';
import { validateObjectId } from '../middleware/validateObjectId.js';
import * as brainController from '../controllers/brain.controller.js';

const router = express.Router();
router.use(validateObjectId('restaurantId'));

router.get(
  '/:restaurantId/brain/pulse',
  requireOwnerOrManager,
  requireActivePlan,
  requirePlanFeature('digest'),
  brainController.getPulse
);
router.get(
  '/:restaurantId/brain/inventory-alerts',
  requireOwnerOrManager,
  requireActivePlan,
  requirePlanFeature('inventory'),
  brainController.getInventoryAlerts
);
router.get(
  '/:restaurantId/brain/prep-today',
  requireOwnerOrManager,
  requireActivePlan,
  requirePlanFeature('inventory'),
  brainController.getPrepToday
);
router.get(
  '/:restaurantId/brain/churn',
  requireOwnerOrManager,
  requireActivePlan,
  requirePlanFeature('repeatCustomer'),
  brainController.getChurnReport
);
router.get(
  '/:restaurantId/brain/offer-suggestions',
  requireOwnerOrManager,
  requireActivePlan,
  requirePlanFeature('deadHourOffers'),
  brainController.getOfferSuggestions
);
router.post(
  '/:restaurantId/brain/offer-suggestions/activate',
  requireOwnerOrManager,
  requireActivePlan,
  requirePlanFeature('deadHourOffers'),
  brainController.activateOfferSuggestion
);
router.get(
  '/:restaurantId/brain/menu-doctor',
  requireOwner,
  requireActivePlan,
  requirePlanFeature('menuMatrix'),
  brainController.getMenuDoctor
);
router.post(
  '/:restaurantId/brain/ask',
  requireOwnerOrManager,
  requireActivePlan,
  requirePlanFeature('brainAsk'),
  brainController.askOwner
);
router.post(
  '/:restaurantId/brain/ask/confirm',
  requireOwnerOrManager,
  requireActivePlan,
  requirePlanFeature('brainAsk'),
  brainController.confirmAskAction
);

export default router;
