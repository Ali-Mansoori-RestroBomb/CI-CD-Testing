import express from 'express';
import { requireOwnerOrManager } from '../middleware/auth.middleware.js';
import { requireActivePlan, requirePlanFeature } from '../middleware/planFeatures.js';
import { validateObjectId } from '../middleware/validateObjectId.js';
import { getMasterRegister } from '../controllers/masterRegister.controller.js';

const router = express.Router();
router.use(validateObjectId('restaurantId'));

// Monthly audit ledger — owner/manager only (accountant deliberately excluded), Growth+ (shiftReports).
router.get('/:restaurantId/reports/master', requireOwnerOrManager, requireActivePlan, requirePlanFeature('shiftReports'), getMasterRegister);

export default router;
