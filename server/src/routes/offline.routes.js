import express from 'express';
import { requireOrdersTableMap } from '../middleware/auth.middleware.js';
import { requireActivePlan, requirePlanFeature } from '../middleware/planFeatures.js';
import { dispenseLeases, replayOps } from '../controllers/offline.controller.js';

const router = express.Router();

// POS-role staff (owner/manager/supervisor/cashier), Growth+ (offlineMode feature).
const guard = [requireOrdersTableMap, requireActivePlan, requirePlanFeature('offlineMode')].flat();

router.post('/:restaurantId/offline/leases', guard, dispenseLeases);
router.post('/:restaurantId/offline/replay', guard, replayOps);

export default router;
