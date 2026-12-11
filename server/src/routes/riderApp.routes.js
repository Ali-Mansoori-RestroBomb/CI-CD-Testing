import express from 'express';
import { requireRiderAuth } from '../middleware/auth.middleware.js';
import { validateObjectId } from '../middleware/validateObjectId.js';
import * as riderAuthController from '../controllers/riderAuth.controller.js';
import * as riderDeliveryController from '../controllers/riderDelivery.controller.js';

const router = express.Router();
router.use(validateObjectId('orderId'));

router.post('/login', riderAuthController.riderLogin);
router.get('/me', requireRiderAuth, riderAuthController.getRiderMe);
router.post('/logout', requireRiderAuth, riderAuthController.riderLogout);
router.get('/orders', requireRiderAuth, riderDeliveryController.listMyDeliveries);
router.get('/orders/:orderId', requireRiderAuth, riderDeliveryController.getDeliveryDetail);
router.get('/push-config', requireRiderAuth, riderDeliveryController.getRiderPushConfig);
router.post('/push-subscription', requireRiderAuth, riderDeliveryController.saveRiderPush);
router.post('/orders/:orderId/pickup', requireRiderAuth, riderDeliveryController.riderPickup);
router.patch('/orders/:orderId/status', requireRiderAuth, riderDeliveryController.markDelivered);

export default router;
