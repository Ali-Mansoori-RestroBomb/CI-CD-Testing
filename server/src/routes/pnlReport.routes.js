// server/src/routes/pnlReport.routes.js
import express from 'express';
import { requireOwnerOrAccountant } from '../middleware/auth.middleware.js';
import { requireActivePlan, requirePlanFeature } from '../middleware/planFeatures.js';
import { validateObjectId } from '../middleware/validateObjectId.js';
import { getPnlReport, createAdjustment, listAdjustments, deleteAdjustment } from '../controllers/pnlReport.controller.js';

const router = express.Router();
router.use(validateObjectId('restaurantId'));

router.get(
  '/:restaurantId/reports/pnl',
  requireOwnerOrAccountant,
  requireActivePlan,
  requirePlanFeature('pnl'),
  getPnlReport
);

const adjGate = [requireOwnerOrAccountant, requireActivePlan, requirePlanFeature('pnl')];
router.get('/:restaurantId/reports/pnl/adjustments', ...adjGate, listAdjustments);
router.post('/:restaurantId/reports/pnl/adjustments', ...adjGate, createAdjustment);
router.delete('/:restaurantId/reports/pnl/adjustments/:id', ...adjGate, deleteAdjustment);

export default router;
