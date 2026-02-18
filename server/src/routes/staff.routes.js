import express from 'express';
import { requireOwnerOrManager } from '../middleware/auth.middleware.js';
import { requireActivePlan } from '../middleware/planFeatures.js';
import * as staffController from '../controllers/staff.controller.js';

const router = express.Router();

router.get('/:restaurantId/staff', requireOwnerOrManager, requireActivePlan, staffController.list);
router.post('/:restaurantId/staff', requireOwnerOrManager, requireActivePlan, staffController.create);
router.delete('/:restaurantId/staff/:staffId', requireOwnerOrManager, requireActivePlan, staffController.remove);

export default router;
