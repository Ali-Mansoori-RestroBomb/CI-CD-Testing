import express from 'express';
import { requireOwner } from '../middleware/auth.middleware.js';
import { requireActivePlan, requirePlanFeature } from '../middleware/planFeatures.js';
import { validateObjectId } from '../middleware/validateObjectId.js';
import * as brainController from '../controllers/brain.controller.js';

const router = express.Router();
router.use(validateObjectId('restaurantId'));

router.get('/:restaurantId/brain/pulse', requireOwner, requireActivePlan, requirePlanFeature('digest'), brainController.getPulse);

export default router;
