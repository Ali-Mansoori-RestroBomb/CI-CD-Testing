import express from 'express';
import { requireOwnerOrManager } from '../middleware/auth.middleware.js';
import { validateObjectId } from '../middleware/validateObjectId.js';
import { requireOutletMatch } from './ops.routes.js';
import * as ctrl from '../controllers/supportChat.owner.controller.js';
import { uploadSupportAttachment } from './supportChatUpload.js';

// Deliberately NOT requireActivePlan / requirePlanFeature: an owner whose plan
// expired or is suspended must still be able to ask for help.
//
// The id check is per-route, not `router.use(validateObjectId(...))`: a pathless
// router.use runs before `:restaurantId` is matched, so req.params is empty and
// it would never fire (see the note in ops.routes.js).
const router = express.Router();
const gate = [validateObjectId('restaurantId'), ...requireOwnerOrManager, requireOutletMatch];

router.get('/:restaurantId/support/chat', ...gate, ctrl.getChat);
router.post('/:restaurantId/support/chat/messages', ...gate, ctrl.postMessage);
router.get('/:restaurantId/support/chat/messages', ...gate, ctrl.getMessages);
router.post('/:restaurantId/support/chat/read', ...gate, ctrl.markRead);
router.post('/:restaurantId/support/chat/satisfaction', ...gate, ctrl.postSatisfaction);
router.post('/:restaurantId/support/chat/attachments', ...gate, ...uploadSupportAttachment((req) => req.params.restaurantId));

export default router;
