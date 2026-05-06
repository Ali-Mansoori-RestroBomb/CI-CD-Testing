import express from 'express';
import { requireOwner, requireOwnerOrManager, requireRestaurant, requireRestaurantOrPrintRelay } from '../middleware/auth.middleware.js';
import { requireActivePlan, requirePlanFeature } from '../middleware/planFeatures.js';
import * as restaurantController from '../controllers/restaurant.controller.js';
import sessionsRouter from './sessions.routes.js';

const router = express.Router();

router.get('/me', requireRestaurant, restaurantController.getMe);
router.patch('/me/onboarding', requireOwnerOrManager, restaurantController.updateOnboarding);
router.get('/me/delivery-qr', requireRestaurant, restaurantController.getDeliveryQR);
router.patch('/me', requireOwnerOrManager, requireActivePlan, restaurantController.patchMe);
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

// ── Dismissed banner flags ──
router.patch('/me/dismissed-flags', requireOwner, restaurantController.updateDismissedFlags);

// ── Print relay: JWT or long-lived key (Bearer rbpr_…) ──
router.get('/me/print-agent/status', requireOwner, requireActivePlan, restaurantController.getPrintAgentStatus);
router.post('/me/print-agent-token', requireOwner, restaurantController.generatePrintAgentToken);
router.post('/me/print-relay-keys', requireOwnerOrManager, restaurantController.createPrintRelayKey);
router.get('/me/print-relay-keys', requireOwnerOrManager, restaurantController.listPrintRelayKeys);
router.delete('/me/print-relay-keys/:keyId', requireOwnerOrManager, restaurantController.revokePrintRelayKey);
router.get('/me/print-jobs', requireRestaurantOrPrintRelay, restaurantController.getPendingPrintJobs);
router.patch('/me/print-jobs/:jobId/done', requireRestaurantOrPrintRelay, restaurantController.markPrintJobDone);

router.use('/sessions', sessionsRouter);

export default router;
