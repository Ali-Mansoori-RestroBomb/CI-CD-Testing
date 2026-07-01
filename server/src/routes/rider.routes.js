import express from 'express';
import { requireOwnerOrManager, requireOrdersTableMap } from '../middleware/auth.middleware.js';
import { requireActivePlan } from '../middleware/planFeatures.js';
import { validateObjectId } from '../middleware/validateObjectId.js';
import * as riderController from '../controllers/rider.controller.js';

const router = express.Router();
router.use(validateObjectId('restaurantId', 'riderId'));

// Read includes supervisor so the Orders page rider-assign dropdown populates for them. Create/edit/delete stay owner/manager.
router.get('/:restaurantId/riders', requireOrdersTableMap, requireActivePlan, riderController.listRiders);
router.post('/:restaurantId/riders', requireOwnerOrManager, requireActivePlan, riderController.createRider);
router.patch('/:restaurantId/riders/:riderId', requireOwnerOrManager, requireActivePlan, riderController.updateRider);
router.delete('/:restaurantId/riders/:riderId', requireOwnerOrManager, requireActivePlan, riderController.deleteRider);

export default router;
