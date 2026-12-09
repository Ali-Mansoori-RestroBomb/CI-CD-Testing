import express from 'express';
import { requireOwnerOrManager } from '../middleware/auth.middleware.js';
import { requireActivePlan } from '../middleware/planFeatures.js';
import { validateObjectId } from '../middleware/validateObjectId.js';
import * as complaintController from '../controllers/complaint.controller.js';

const router = express.Router();
router.use(validateObjectId('restaurantId', 'complaintId'));

router.get('/:restaurantId/complaints', requireOwnerOrManager, requireActivePlan, complaintController.listComplaints);
router.patch('/:restaurantId/complaints/:complaintId', requireOwnerOrManager, requireActivePlan, complaintController.updateComplaint);

export default router;
