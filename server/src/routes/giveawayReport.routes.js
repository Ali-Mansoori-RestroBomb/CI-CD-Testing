import express from 'express';
import { requireOwnerOrManager } from '../middleware/auth.middleware.js';
import { validateObjectId } from '../middleware/validateObjectId.js';
import { getGiveawayReport } from '../controllers/giveawayReport.controller.js';

const router = express.Router();
router.use(validateObjectId('restaurantId'));

// Owner/manager-only give-away (internal punch) report — no plan gate (operational).
router.get('/:restaurantId/reports/giveaways', requireOwnerOrManager, getGiveawayReport);

export default router;
