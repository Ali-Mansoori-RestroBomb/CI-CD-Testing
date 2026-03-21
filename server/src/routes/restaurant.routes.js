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

export default router;
