import express from 'express';
import { requireOwner, requireRestaurant } from '../middleware/auth.middleware.js';
import { requireActivePlan, requirePlanFeature } from '../middleware/planFeatures.js';
import * as restaurantController from '../controllers/restaurant.controller.js';

const router = express.Router();

router.get('/me', requireRestaurant, restaurantController.getMe);
router.get('/me/delivery-qr', requireRestaurant, restaurantController.getDeliveryQR);
router.patch('/me', requireOwner, requireActivePlan, restaurantController.patchMe);
router.post('/me/settings/test-print', requireOwner, requireActivePlan, restaurantController.testPrint);
router.post('/me/push-subscription', requireOwner, restaurantController.saveOwnerPushSubscriptionHandler);
router.post('/me/send-marketing-push', requireOwner, requireActivePlan, requirePlanFeature('push'), restaurantController.sendMarketingPush);
router.get('/me/payment-config', requireOwner, restaurantController.getPaymentConfigOwner);
router.patch('/me/payment-config', requireOwner, requireActivePlan, requirePlanFeature('onlinePayments'), restaurantController.updatePaymentConfig);
router.get('/me/frequent-items', requireRestaurant, requireActivePlan, restaurantController.getFrequentItems);
router.get('/me/ordering-flow', requireOwner, requireActivePlan, restaurantController.getOrderingFlow);
router.put(
  '/me/ordering-flow',
  requireOwner,
  requireActivePlan,
  requirePlanFeature('decisionTree'),
  restaurantController.updateOrderingFlow
);
router.get('/me/guided-flow', requireRestaurant, requireActivePlan, restaurantController.getGuidedFlow);
router.put(
  '/me/guided-flow',
  requireOwner,
  requireActivePlan,
  requirePlanFeature('decisionTree'),
  restaurantController.updateGuidedFlow
);
router.get('/me/fast-pos-flow', requireRestaurant, requireActivePlan, restaurantController.getFastPosFlow);
router.put(
  '/me/fast-pos-flow',
  requireOwner,
  requireActivePlan,
  requirePlanFeature('fastPos'),
  restaurantController.updateFastPosFlow
);

// ── Print relay endpoints (polled by local relay agent) ──
router.get('/me/print-jobs', requireRestaurant, restaurantController.getPendingPrintJobs);
router.patch('/me/print-jobs/:jobId/done', requireRestaurant, restaurantController.markPrintJobDone);

export default router;
