import express from 'express';
import { requireOwnerOrManager } from '../middleware/auth.middleware.js';
import { requireActivePlan } from '../middleware/planFeatures.js';
import * as riderController from '../controllers/rider.controller.js';

const router = express.Router();

router.get('/:restaurantId/riders', requireOwnerOrManager, requireActivePlan, riderController.listRiders);
router.post('/:restaurantId/riders', requireOwnerOrManager, requireActivePlan, riderController.createRider);
router.patch('/:restaurantId/riders/:riderId', requireOwnerOrManager, requireActivePlan, riderController.updateRider);
router.delete('/:restaurantId/riders/:riderId', requireOwnerOrManager, requireActivePlan, riderController.deleteRider);

export default router;
