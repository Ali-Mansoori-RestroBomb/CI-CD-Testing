import { requireVoiceSpine } from '../middleware/voiceSpine.middleware.js';
import express from 'express';
import { requireOwner, requireOwnerOrManager, authenticate } from '../middleware/auth.middleware.js';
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
  '/:restaurantId/brain/kitchen/bottlenecks',
  requireOwnerOrManager,
  requireActivePlan,
  requirePlanFeature('digest'),
  brainController.getKitchenBottlenecks
);
router.get(
  '/:restaurantId/brain/staff/insights',
  requireOwnerOrManager,
  requireActivePlan,
  requirePlanFeature('digest'),
  brainController.getStaffInsights
);
router.get(
  '/:restaurantId/brain/complaints/patterns',
  requireOwnerOrManager,
  requireActivePlan,
  requirePlanFeature('digest'),
  brainController.getComplaintPatterns
);
router.get(
  '/:restaurantId/brain/forecast',
  requireOwnerOrManager,
  requireActivePlan,
  requirePlanFeature('digest'),
  brainController.getRevenueForecast
);
router.get(
  '/:restaurantId/brain/pricing/suggestions',
  requireOwnerOrManager,
  requireActivePlan,
  requirePlanFeature('menuMatrix'),
  brainController.getPricingSuggestions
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
router.post(
  '/:restaurantId/brain/kitchen/sequence',
  requireOwnerOrManager,
  requireActivePlan,
  requirePlanFeature('digest'),
  brainController.getKitchenSequence
);
router.post(
  '/:restaurantId/brain/nudge',
  requireOwnerOrManager,
  requireActivePlan,
  requirePlanFeature('digest'),
  brainController.getNudge
);
router.post(
  '/:restaurantId/brain/reorder',
  requireOwnerOrManager,
  requireActivePlan,
  requirePlanFeature('digest'),
  brainController.getReorder
);
router.post(
  '/:restaurantId/brain/review-response',
  requireOwnerOrManager,
  requireActivePlan,
  requirePlanFeature('digest'),
  brainController.getReviewResponse
);
router.get(
  '/:restaurantId/brain/stats',
  requireOwnerOrManager,
  requireActivePlan,
  requirePlanFeature('digest'),
  brainController.getBrainStats
);
router.post(
  '/:restaurantId/brain/inventory/scan',
  requireOwnerOrManager,
  requireActivePlan,
  requirePlanFeature('inventory'),
  brainController.scanInventory
);
router.post(
  '/:restaurantId/brain/inventory/action',
  requireOwnerOrManager,
  requireActivePlan,
  requirePlanFeature('inventory'),
  brainController.inventoryAction
);
router.get(
  '/:restaurantId/brain/expected-stock',
  requireOwnerOrManager,
  requireActivePlan,
  requirePlanFeature('brainExpectedStock'),
  brainController.getExpectedStock
);
router.get(
  '/:restaurantId/brain/advisor',
  requireOwnerOrManager,
  requireActivePlan,
  requirePlanFeature('brainAsk'),
  brainController.getAdvisor
);
// Floor bubble — any authenticated staff; the controller resolves the role bucket + verifies the restaurant.
router.get('/:restaurantId/floor/signals', authenticate, brainController.getFloorSignals);
// ROI receipt — Sling's accepted upsells + revenue over a window (proof loop).
router.get('/:restaurantId/floor/upsell-roi', authenticate, brainController.getUpsellRoi);
// Context-aware cart upsell — coach suggestions from the brain (time/weather/menu aware).
router.post('/:restaurantId/floor/cart-upsell', authenticate, brainController.getCartUpsell);
// Sling speaks — TTS a coach/floor line to the earphone.
router.post('/:restaurantId/floor/voice/speak', authenticate, requireVoiceSpine, brainController.speakLine);

export default router;
