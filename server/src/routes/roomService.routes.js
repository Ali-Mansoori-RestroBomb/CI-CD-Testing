import express from 'express';
import { requireOwnerOrManager, requireCaptain } from '../middleware/auth.middleware.js';
import { requireActivePlan, requirePlanFeature } from '../middleware/planFeatures.js';
import { validateObjectId } from '../middleware/validateObjectId.js';
import * as roomServiceController from '../controllers/roomService.controller.js';

const router = express.Router();
router.use(validateObjectId('restaurantId', 'orderId'));

router.post(
  '/:restaurantId/room-service/rooms',
  requireOwnerOrManager,
  requireActivePlan,
  requirePlanFeature('roomService'),
  roomServiceController.createRoom
);
router.get(
  '/:restaurantId/room-service/rooms',
  requireCaptain,
  requireActivePlan,
  roomServiceController.listRooms
);
router.get(
  '/:restaurantId/room-service/queue',
  requireCaptain,
  requireActivePlan,
  roomServiceController.getPendingQueue
);
router.patch(
  '/:restaurantId/room-service/orders/:orderId/approve',
  requireCaptain,
  requireActivePlan,
  roomServiceController.approveOrder
);
router.patch(
  '/:restaurantId/room-service/orders/:orderId/reject',
  requireCaptain,
  requireActivePlan,
  roomServiceController.rejectOrder
);

export default router;
