import express from 'express';
import { requireOwnerOrManager } from '../middleware/auth.middleware.js';
import { requireActivePlan, requirePlanFeature } from '../middleware/planFeatures.js';
import { validateObjectId } from '../middleware/validateObjectId.js';
import * as shiftController from '../controllers/shift.controller.js';

const router = express.Router();
router.use(validateObjectId('restaurantId', 'shiftId'));

const requireShift = requirePlanFeature('shiftReports');

router.post('/:restaurantId/shifts/close', requireOwnerOrManager, requireActivePlan, requireShift, shiftController.closeShift);
router.get('/:restaurantId/shifts', requireOwnerOrManager, requireActivePlan, requireShift, shiftController.listShifts);
router.get('/:restaurantId/shifts/:shiftId', requireOwnerOrManager, requireActivePlan, requireShift, shiftController.getShift);

export default router;
