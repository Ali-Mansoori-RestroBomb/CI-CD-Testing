import express from 'express';
import { requireOrdersTableMap, requireKitchen, requireTableMapOrBilling } from '../middleware/auth.middleware.js';
import { requireActivePlan, requirePlanFeature } from '../middleware/planFeatures.js';
import { validateObjectId } from '../middleware/validateObjectId.js';
import * as orderController from '../controllers/order.controller.js';

const router = express.Router();
router.use(validateObjectId('restaurantId', 'orderId'));

router.get(
  '/:restaurantId/orders',
  requireKitchen,
  requireActivePlan,
  orderController.listOrders
);
router.get(
  '/:restaurantId/orders/active-by-table',
  requireTableMapOrBilling,
  requireActivePlan,
  orderController.getActiveOrdersByTable
);
router.get(
  '/:restaurantId/seating-suggestions',
  requireOrdersTableMap,
  requireActivePlan,
  requirePlanFeature('waitlist'),
  orderController.getSeatingSuggestions
);
router.post(
  '/:restaurantId/orders/manual',
  requireOrdersTableMap,
  requireActivePlan,
  orderController.createManualOrder
);
router.patch(
  '/:restaurantId/orders/:orderId/status',
  requireKitchen,
  requireActivePlan,
  orderController.updateOrderStatus
);
router.patch(
  '/:restaurantId/orders/:orderId/assign-rider',
  requireOrdersTableMap,
  requireActivePlan,
  orderController.assignRider
);

export default router;
