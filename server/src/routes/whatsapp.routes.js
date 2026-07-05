import express from 'express';
import { requireOwner } from '../middleware/auth.middleware.js';
import { requireActivePlan, requirePlanFeature } from '../middleware/planFeatures.js';
import * as ctrl from '../controllers/whatsappSettings.controller.js';

const router = express.Router();

// Owner-only, Growth+ (whatsapp feature). requireOwner is an array; flatten the guard.
const guard = [requireOwner, requireActivePlan, requirePlanFeature('whatsapp')].flat();

router.post('/:restaurantId/whatsapp/link', guard, ctrl.linkNumber);
router.get('/:restaurantId/whatsapp/qr', guard, ctrl.getQr);
router.get('/:restaurantId/whatsapp/status', guard, ctrl.getStatus);
router.delete('/:restaurantId/whatsapp/link', guard, ctrl.unlinkNumber);
router.patch('/:restaurantId/whatsapp/settings', guard, ctrl.updateSettings);
router.get('/:restaurantId/whatsapp/customers', guard, ctrl.listCustomers);
router.post('/:restaurantId/whatsapp/consent', guard, ctrl.setConsentHandler);

export default router;
