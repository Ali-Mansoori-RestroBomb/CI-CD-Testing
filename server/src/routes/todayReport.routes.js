import express from 'express';
import { requireOwnerOrManager } from '../middleware/auth.middleware.js';
import { validateObjectId } from '../middleware/validateObjectId.js';
import { getTodaySummary } from '../controllers/todayReport.controller.js';

const router = express.Router();
router.use(validateObjectId('restaurantId'));

// Operational endpoint — no plan gate. Owner + manager only.
router.get(
  '/:restaurantId/orders/today-summary',
  requireOwnerOrManager,
  getTodaySummary
);

export default router;
