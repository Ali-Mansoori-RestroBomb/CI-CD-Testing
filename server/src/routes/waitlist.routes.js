import express from 'express';
import { requireOrdersTableMap } from '../middleware/auth.middleware.js';
import { requireActivePlan, requirePlanFeature } from '../middleware/planFeatures.js';
import { validateObjectId } from '../middleware/validateObjectId.js';
import * as waitlistController from '../controllers/waitlist.controller.js';

const router = express.Router();
router.use(validateObjectId('restaurantId', 'entryId'));

router.get('/:restaurantId/waitlist', requireOrdersTableMap, requireActivePlan, requirePlanFeature('waitlist'), waitlistController.list);
router.post('/:restaurantId/waitlist', requireOrdersTableMap, requireActivePlan, requirePlanFeature('waitlist'), waitlistController.create);
router.patch('/:restaurantId/waitlist/:entryId', requireOrdersTableMap, requireActivePlan, requirePlanFeature('waitlist'), waitlistController.update);

export default router;
