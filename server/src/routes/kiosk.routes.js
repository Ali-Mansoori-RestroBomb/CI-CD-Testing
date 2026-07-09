import { Router } from 'express';
import { requireOwnerOrManager } from '../middleware/auth.middleware.js';
import { requireActivePlan, requirePlanFeature } from '../middleware/planFeatures.js';
import { getKioskSettings, updateKioskSettings, verifyExitPin } from '../controllers/kiosk.controller.js';

const router = Router({ mergeParams: true });

const kioskGate = [requireOwnerOrManager, requireActivePlan, requirePlanFeature('kioskMode')];

router.get('/kiosk-settings', ...kioskGate, getKioskSettings);
router.patch('/kiosk-settings', ...kioskGate, updateKioskSettings);
router.post('/kiosk-settings/verify-pin', ...kioskGate, verifyExitPin);

export default router;
