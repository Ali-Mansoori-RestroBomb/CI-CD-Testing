import express from 'express';
import { requireOwnerOrManager } from '../middleware/auth.middleware.js';
import { requireActivePlan } from '../middleware/planFeatures.js';
import { validateObjectId } from '../middleware/validateObjectId.js';
import { requireOutletMatch } from './ops.routes.js';
import * as ctrl from '../controllers/supportTicket.controller.js';

// Per-route, not `router.use(validateObjectId(...))`: a pathless router.use runs
// before `:restaurantId` is matched, so req.params is empty and it never fires
// (see ops.routes.js). Without requireOutletMatch the owner of store A could
// reach /restaurants/<B>/support/tickets*.
const router = express.Router();
// Function form, not an arrow: deriveRoleMatrix reads guards from `function x() { return [...] }`.
function gate(...ids) {
  return [validateObjectId('restaurantId', ...ids), ...requireOwnerOrManager, requireOutletMatch, requireActivePlan];
}

router.post('/:restaurantId/support/tickets', ...gate(), ctrl.createTicket);
router.get('/:restaurantId/support/tickets', ...gate(), ctrl.listTickets);
router.get('/:restaurantId/support/tickets/:ticketId', ...gate('ticketId'), ctrl.getTicket);
router.post('/:restaurantId/support/tickets/:ticketId/reply', ...gate('ticketId'), ctrl.replyToTicket);
router.post('/:restaurantId/support/tickets/:ticketId/satisfaction', ...gate('ticketId'), ctrl.submitSatisfaction);

export default router;
