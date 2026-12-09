import express from 'express';
import { requireOwnerOrManager } from '../middleware/auth.middleware.js';
import { requireActivePlan, requirePlanFeature } from '../middleware/planFeatures.js';
import { validateObjectId } from '../middleware/validateObjectId.js';
import { getUnifiedInventory } from '../controllers/unifiedInventory.controller.js';

const router = express.Router();
router.use(validateObjectId('restaurantId'));

// Inventory is Growth+ gated (same as the legacy inventory routes). Brain fields
// attach conditionally inside the controller based on brainExpectedStock.
router.get(
  '/:restaurantId/inventory/unified',
  requireOwnerOrManager,
  requireActivePlan,
  requirePlanFeature('inventory'),
  getUnifiedInventory
);

export default router;
