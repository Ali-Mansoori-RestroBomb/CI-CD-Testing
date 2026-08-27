import express from 'express';
import { requireOwner, requireOwnerOrManager } from '../middleware/auth.middleware.js';
import { requireActivePlan, requirePlanFeature } from '../middleware/planFeatures.js';
import * as attendance from '../controllers/attendance.controller.js';
import * as people from '../controllers/staffEmployment.controller.js';

const router = express.Router();
const requireHr = requirePlanFeature('hr');

// Every path here begins `/:restaurantId/hr/` so `moduleForPath` resolves them
// to the `hr` module — see the single-segment note in config/modules.js.

router.get('/:restaurantId/hr/attendance', requireOwnerOrManager, requireActivePlan, requireHr, attendance.monthGrid);
router.get('/:restaurantId/hr/attendance/:date', requireOwnerOrManager, requireActivePlan, requireHr, attendance.getDay);
router.patch('/:restaurantId/hr/attendance/:date', requireOwnerOrManager, requireActivePlan, requireHr, attendance.patchDay);
router.post('/:restaurantId/hr/attendance/:date/reopen', requireOwner, requireActivePlan, requireHr, attendance.reopenDay);

router.get('/:restaurantId/hr/people', requireOwnerOrManager, requireActivePlan, requireHr, people.listPeople);
// Owner-only: this payload carries wage fields.
router.put('/:restaurantId/hr/people/:staffId', requireOwner, requireActivePlan, requireHr, people.upsertEmployment);

export default router;
