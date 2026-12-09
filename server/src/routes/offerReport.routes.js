import express from 'express';
import { requireOwnerOrManager } from '../middleware/auth.middleware.js';
import { validateObjectId } from '../middleware/validateObjectId.js';
import { getOfferReport } from '../controllers/offerReport.controller.js';

const router = express.Router();
router.use(validateObjectId('restaurantId'));

// Owner/manager-only offer performance report — no plan gate (operational).
router.get('/:restaurantId/reports/offers', requireOwnerOrManager, getOfferReport);

export default router;
