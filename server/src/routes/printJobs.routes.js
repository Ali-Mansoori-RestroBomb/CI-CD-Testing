import express from 'express';
import { requireOrdersOps, requirePosPunch } from '../middleware/auth.middleware.js';
import { requireActivePlan } from '../middleware/planFeatures.js';
import { validateObjectId } from '../middleware/validateObjectId.js';
import * as printJobsController from '../controllers/printJobs.controller.js';

/**
 * Failed-print alerts (flags.printFailureAlerts — the controller answers 404
 * while it is off).
 *
 * Reading the list: anyone on the order screens, kitchen included
 * (requireOrdersOps). Reprinting and dismissing: exactly who may reprint a
 * ticket today — the same guard as POST /:restaurantId/orders/print
 * (requirePosPunch), so kitchen can see a failure but not act on it. Paired
 * kitchen screens (device tokens) get none of these: the banner is not on the
 * board, and widening what a TV can reach is its own decision
 * (routes/kdsRouteScope.test.js).
 *
 * Governed by the Orders module (config/modules.js maps `print-jobs` there):
 * `orders:view` reads the list, `orders:print` reprints and dismisses.
 */
const router = express.Router();

router.get(
  '/:restaurantId/print-jobs/unresolved',
  requireOrdersOps,
  validateObjectId('restaurantId'),
  requireActivePlan,
  printJobsController.listUnresolved
);
router.post(
  '/:restaurantId/print-jobs/retry',
  requirePosPunch,
  validateObjectId('restaurantId'),
  requireActivePlan,
  printJobsController.retryJobs
);
router.post(
  '/:restaurantId/print-jobs/dismiss',
  requirePosPunch,
  validateObjectId('restaurantId'),
  requireActivePlan,
  printJobsController.dismissJobs
);

// Reroute a dead printer's tickets to a working one. Reading the choice of
// targets: the list guard. Acting: the reprint guard.
router.get(
  '/:restaurantId/print-jobs/targets',
  requireOrdersOps,
  validateObjectId('restaurantId'),
  requireActivePlan,
  printJobsController.listTargets
);
router.post(
  '/:restaurantId/print-jobs/reroute',
  requirePosPunch,
  validateObjectId('restaurantId'),
  requireActivePlan,
  printJobsController.rerouteJobs
);
router.post(
  '/:restaurantId/print-redirects',
  requirePosPunch,
  validateObjectId('restaurantId'),
  requireActivePlan,
  printJobsController.setRedirect
);
router.delete(
  '/:restaurantId/print-redirects/:fromKey',
  requirePosPunch,
  validateObjectId('restaurantId'),
  requireActivePlan,
  printJobsController.clearRedirect
);

export default router;
