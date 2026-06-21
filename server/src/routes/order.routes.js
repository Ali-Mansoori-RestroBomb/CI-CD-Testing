import express from 'express';
import { requireOrdersTableMap, requireKitchen, requireTableMapOrBilling, requireOwnerOrManager } from '../middleware/auth.middleware.js';
import { requireActivePlan, requirePlanFeature } from '../middleware/planFeatures.js';
import { validateObjectId } from '../middleware/validateObjectId.js';
import * as orderController from '../controllers/order.controller.js';

const router = express.Router();
router.use(validateObjectId('restaurantId', 'orderId'));

router.get(
  '/:restaurantId/orders/pipeline-counts',
  requireKitchen,
  requireActivePlan,
  orderController.pipelineCounts
);
router.get(
  '/:restaurantId/orders/summary',
  requireKitchen,
  requireActivePlan,
  orderController.ordersSummary
);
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
router.post(
  '/:restaurantId/orders/print',
  requireOrdersTableMap,
  requireActivePlan,
  orderController.printOrderEscpos
);
router.get(
  '/:restaurantId/orders/:orderId/receipt-escpos',
  requireOrdersTableMap,
  requireActivePlan,
  orderController.getOrderReceiptEscpos
);
router.patch(
  '/:restaurantId/orders/:orderId/status',
  requireKitchen,
  requireActivePlan,
  orderController.updateOrderStatus
);
router.patch(
  '/:restaurantId/orders/:orderId/wave-done',
  requireKitchen,
  requireActivePlan,
  orderController.markWaveDone
);
router.post(
  '/:restaurantId/orders/wave-done-batch',
  requireKitchen,
  requireActivePlan,
  orderController.markWaveDoneBatch
);
router.post(
  '/:restaurantId/orders/mark-cafe-items-done',
  requireKitchen,
  requireActivePlan,
  orderController.markCafeItemsDone
);
router.post(
  '/:restaurantId/orders/mark-items-served',
  requireKitchen,
  requireActivePlan,
  orderController.markItemsServed
);
router.patch(
  '/:restaurantId/orders/:orderId/assign-rider',
  requireOrdersTableMap,
  requireActivePlan,
  orderController.assignRider
);
router.post(
  '/:restaurantId/sessions/:sessionId/split-bill',
  requireOrdersTableMap,
  requireActivePlan,
  requirePlanFeature('splitBill'),
  orderController.splitBill
);
router.patch(
  '/:restaurantId/orders/:orderId/cancel',
  requireOwnerOrManager,
  requireActivePlan,
  orderController.cancelOrder
);

export default router;
