import express from 'express';
import { requireOrdersTableMap } from '../middleware/auth.middleware.js';
import { requireActivePlan, requirePlanFeature } from '../middleware/planFeatures.js';
import { registerOfflineDevice, replayOps } from '../controllers/offline.controller.js';

const router = express.Router();

// POS-role staff (owner/manager/supervisor/cashier), Growth+ (offlineMode feature).
const guard = [requireOrdersTableMap, requireActivePlan, requirePlanFeature('offlineMode')].flat();

router.post('/:restaurantId/offline/device', guard, registerOfflineDevice);
router.post('/:restaurantId/offline/replay', guard, replayOps);

/**
 * Retired 2026-08-10. A lease reserved contiguous blocks of order/token/invoice numbers
 * by advancing the live counters, so reserving 200 tokens moved the day's first customer
 * to #201 and inflated the ORD sequence permanently. Devices now register for a label
 * instead and take real numbers at replay.
 *
 * Answered rather than removed: a browser still running the old bundle calls this on load.
 * Its ensureLease() catch keeps whatever lease it already cached until the tab reloads, so
 * it degrades quietly and stops burning new numbers immediately.
 */
router.post('/:restaurantId/offline/leases', guard, (_req, res) =>
  res.status(410).json({ error: 'Number leases are retired — devices register for a label instead.' }));

export default router;
