import express from 'express';
import { requirePermission } from '../middleware/auth.middleware.js';
import { validateObjectId } from '../middleware/validateObjectId.js';
import { injectAuditHelper } from '../middleware/adminAudit.middleware.js';
import * as ctrl from '../controllers/supportChat.admin.controller.js';
import { uploadSupportAttachment } from './supportChatUpload.js';

// The id check is per-route: a pathless router.use runs before `:id` is matched,
// so req.params is empty there and it would never fire (see ops.routes.js).
const router = express.Router();
router.use(injectAuditHelper);
const gate = requirePermission('support_chat');
const id = validateObjectId('id');

router.get('/pool', ...gate, ctrl.getPool);
router.get('/mine', ...gate, ctrl.getMine);
router.post('/:id/claim', id, ...gate, ctrl.claimTicket);
router.post('/:id/release', id, ...gate, ctrl.releaseTicket);
router.post('/:id/reassign', id, ...gate, ctrl.reassignTicket);
router.post('/:id/resolve', id, ...gate, ctrl.resolveTicket);
router.get('/:id/messages', id, ...gate, ctrl.getThread);
router.post('/:id/messages', id, ...gate, ctrl.postAdminMessage);
router.post('/:id/read', id, ...gate, ctrl.markRead);
router.get('/:id/contact', id, ...gate, ctrl.getContact);
router.patch('/:id', id, ...gate, ctrl.patchTicket);
router.post('/:id/notes', id, ...gate, ctrl.addNote);
router.post('/:id/attachments', id, ...gate, ctrl.assertCanAttach, ...uploadSupportAttachment((req) => `ticket-${req.params.id}`));

export default router;
