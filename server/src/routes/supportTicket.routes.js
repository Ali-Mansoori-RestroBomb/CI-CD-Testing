import express from 'express';
import { requireOwnerOrManager } from '../middleware/auth.middleware.js';
import { requireActivePlan } from '../middleware/planFeatures.js';
import { validateObjectId } from '../middleware/validateObjectId.js';
import * as ctrl from '../controllers/supportTicket.controller.js';

const router = express.Router();
router.use(validateObjectId('restaurantId', 'ticketId'));

router.post('/:restaurantId/support/tickets', requireOwnerOrManager, requireActivePlan, ctrl.createTicket);
router.get('/:restaurantId/support/tickets', requireOwnerOrManager, requireActivePlan, ctrl.listTickets);
router.get('/:restaurantId/support/tickets/:ticketId', requireOwnerOrManager, requireActivePlan, ctrl.getTicket);
router.post('/:restaurantId/support/tickets/:ticketId/reply', requireOwnerOrManager, requireActivePlan, ctrl.replyToTicket);
router.post('/:restaurantId/support/tickets/:ticketId/satisfaction', requireOwnerOrManager, requireActivePlan, ctrl.submitSatisfaction);

export default router;
