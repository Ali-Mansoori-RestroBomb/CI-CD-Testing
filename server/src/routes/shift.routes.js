import express from 'express';
import { requireReports, requireCashDrawerView, requireCashDrawerOps } from '../middleware/auth.middleware.js';
import { requireActivePlan, requirePlanFeature } from '../middleware/planFeatures.js';
import { validateObjectId } from '../middleware/validateObjectId.js';
import * as shiftController from '../controllers/shift.controller.js';

const router = express.Router();
router.use(validateObjectId('restaurantId', 'shiftId'));

const requireShift = requirePlanFeature('shiftReports');

// Close is an operational cash-reconciliation action → owner/manager only.
router.post('/:restaurantId/shifts/close', requireCashDrawerOps, requireActivePlan, requireShift, shiftController.closeShift);
router.post('/:restaurantId/shifts/open', requireCashDrawerOps, requireActivePlan, requireShift, shiftController.openShift);
// Correct a mistake in the open drawer (e.g. wrong opening float) → owner/manager only.
router.patch('/:restaurantId/shifts/current', requireCashDrawerOps, requireActivePlan, requireShift, shiftController.editCurrentShift);
// Live drawer view is operational → owner/manager/cashier.
router.get('/:restaurantId/shifts/current', requireCashDrawerView, requireActivePlan, requireShift, shiftController.getCurrentShift);
router.get('/:restaurantId/shifts/report', requireCashDrawerView, requireActivePlan, requireShift, shiftController.getDailyReport);
// Reads are report views → owner/manager/accountant.
router.get('/:restaurantId/shifts', requireReports, requireActivePlan, requireShift, shiftController.listShifts);
router.get('/:restaurantId/shifts/:shiftId', requireReports, requireActivePlan, requireShift, shiftController.getShift);

export default router;
