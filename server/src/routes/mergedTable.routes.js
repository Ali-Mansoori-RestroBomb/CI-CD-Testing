import express from 'express';
import { requireOwnerOrManager } from '../middleware/auth.middleware.js';
import { requireActivePlan, requirePlanFeature } from '../middleware/planFeatures.js';
import { validateObjectId } from '../middleware/validateObjectId.js';
import * as mergedTableController from '../controllers/mergedTable.controller.js';

const router = express.Router();
router.use(validateObjectId('restaurantId', 'groupId'));

router.get(
  '/:restaurantId/merged-tables',
  requireOwnerOrManager,
  requireActivePlan,
  requirePlanFeature('waitlist'),
  mergedTableController.list
);
router.post(
  '/:restaurantId/merged-tables',
  requireOwnerOrManager,
  requireActivePlan,
  requirePlanFeature('waitlist'),
  mergedTableController.create
);
router.patch(
  '/:restaurantId/merged-tables/:groupId',
  requireOwnerOrManager,
  requireActivePlan,
  requirePlanFeature('waitlist'),
  mergedTableController.update
);
router.delete(
  '/:restaurantId/merged-tables/:groupId',
  requireOwnerOrManager,
  requireActivePlan,
  requirePlanFeature('waitlist'),
  mergedTableController.remove
);

export default router;
