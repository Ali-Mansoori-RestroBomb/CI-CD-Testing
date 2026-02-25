import express from 'express';
import { requireOwner } from '../middleware/auth.middleware.js';
import { requireActivePlan, requirePlanFeature } from '../middleware/planFeatures.js';
import { validateObjectId } from '../middleware/validateObjectId.js';
import * as analyticsController from '../controllers/analytics.controller.js';

const router = express.Router();
router.use(validateObjectId('restaurantId'));

router.get('/:restaurantId/analytics/overview', requireOwner, requireActivePlan, requirePlanFeature('analytics'), analyticsController.getOverview);
router.get('/:restaurantId/analytics/revenue', requireOwner, requireActivePlan, requirePlanFeature('analytics'), analyticsController.getRevenue);
router.get('/:restaurantId/analytics/dishes', requireOwner, requireActivePlan, requirePlanFeature('analytics'), analyticsController.getDishes);
router.get('/:restaurantId/analytics/customer-segments', requireOwner, requireActivePlan, requirePlanFeature('analytics'), analyticsController.getCustomerSegments);

export default router;
