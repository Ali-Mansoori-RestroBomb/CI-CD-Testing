// server/src/routes/pnlReport.routes.js
import express from 'express';
import { requireOwnerOrAccountant } from '../middleware/auth.middleware.js';
import { requireActivePlan, requirePlanFeature } from '../middleware/planFeatures.js';
import { validateObjectId } from '../middleware/validateObjectId.js';
import { getPnlReport } from '../controllers/pnlReport.controller.js';

const router = express.Router();
router.use(validateObjectId('restaurantId'));

router.get(
  '/:restaurantId/reports/pnl',
  requireOwnerOrAccountant,
  requireActivePlan,
  requirePlanFeature('pnl'),
  getPnlReport
);

export default router;
