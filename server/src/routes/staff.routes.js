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
import * as customRoleController from '../controllers/customRole.controller.js';

const router = express.Router();
router.use(validateObjectId('restaurantId', 'staffId', 'roleId'));

// Owner-built role presets (#28). Read is open to managers so the Team page
// can show the picker; writing a preset is owner-only — a manager who could
// edit one could widen their own access through it.
router.get('/:restaurantId/custom-roles', requireOwnerOrManager, requireActivePlan, customRoleController.listCustomRoles);
router.post('/:restaurantId/custom-roles', requireOwner, requireActivePlan, customRoleController.createCustomRole);
router.patch('/:restaurantId/custom-roles/:roleId', requireOwner, requireActivePlan, customRoleController.updateCustomRole);
router.delete('/:restaurantId/custom-roles/:roleId', requireOwner, requireActivePlan, customRoleController.deleteCustomRole);

router.get('/:restaurantId/staff', requireOwnerOrManager, requireActivePlan, staffController.list);
router.post('/:restaurantId/staff', requireOwnerOrManager, requireActivePlan, staffController.create);
router.get(
  '/:restaurantId/staff/names',
  ...requireTableMapOrBilling,
  requireActivePlan,
  staffController.listNames
);
// Moving a member between branches of one chain. Owner only: a manager cannot
// create staff at another branch, so they must not be able to place one there
// either. The controller checks both restaurants share a groupId.
router.get(
  '/:restaurantId/staff/transfer-targets',
  requireOwner,
  requireActivePlan,
  staffController.transferTargets
);
router.post(
  '/:restaurantId/staff/:staffId/transfer',
  requireOwner,
  requireActivePlan,
  staffController.transfer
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
router.patch('/:restaurantId/staff/:staffId/permissions', requireOwner, requireActivePlan, staffController.updatePermissions);
router.patch('/:restaurantId/staff/:staffId/deactivate', requireOwner, staffController.deactivateStaff);
router.patch('/:restaurantId/staff/:staffId/reactivate', requireOwner, staffController.reactivateStaff);

export default router;
