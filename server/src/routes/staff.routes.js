import express from 'express';
import {
  requireOwner,
  requireOwnerOrManager,
  requireStaffPushSubscribe,
  requireTableMapOrBilling,
} from '../middleware/auth.middleware.js';
import { requireActivePlan } from '../middleware/planFeatures.js';
import { validateObjectId } from '../middleware/validateObjectId.js';
import * as staffController from '../controllers/staff.controller.js';

const router = express.Router();
router.use(validateObjectId('restaurantId', 'staffId'));

router.get('/:restaurantId/staff', requireOwnerOrManager, requireActivePlan, staffController.list);
router.post('/:restaurantId/staff', requireOwnerOrManager, requireActivePlan, staffController.create);
router.get(
  '/:restaurantId/staff/names',
  ...requireTableMapOrBilling,
  requireActivePlan,
  staffController.listNames
);
router.post(
  '/:restaurantId/staff/push-subscribe',
  ...requireStaffPushSubscribe,
  requireActivePlan,
  staffController.pushSubscribe
);
router.delete(
  '/:restaurantId/staff/push-unsubscribe',
  ...requireStaffPushSubscribe,
  requireActivePlan,
  staffController.pushUnsubscribe
);
router.delete('/:restaurantId/staff/:staffId', requireOwnerOrManager, requireActivePlan, staffController.remove);
// Edit name / role / password. Role rules are enforced in the controller, the
// same way creation does it.
router.patch('/:restaurantId/staff/:staffId', requireOwnerOrManager, requireActivePlan, staffController.updateStaff);
// Owner only: a manager who could edit access could widen their own (#28).
router.patch('/:restaurantId/staff/:staffId/permissions', requireOwner, staffController.updatePermissions);
router.patch('/:restaurantId/staff/:staffId/deactivate', requireOwner, staffController.deactivateStaff);
router.patch('/:restaurantId/staff/:staffId/reactivate', requireOwner, staffController.reactivateStaff);

export default router;
