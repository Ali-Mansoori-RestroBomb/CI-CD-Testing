import express from 'express';
import { requirePermission } from '../middleware/auth.middleware.js';
import { validateObjectId } from '../middleware/validateObjectId.js';
import { injectAuditHelper } from '../middleware/adminAudit.middleware.js';
import * as ctrl from '../controllers/supportQueue.controller.js';

const router = express.Router();
router.use(injectAuditHelper);
router.use(validateObjectId('id'));

router.get('/', ...requirePermission('support_queue'), ctrl.getSupportQueue);

router.get('/complaints/:id', ...requirePermission('support_queue'), ctrl.getComplaintDetail);
router.patch('/complaints/:id', ...requirePermission('support_queue'), ctrl.updateComplaint);
router.post('/complaints/:id/notes', ...requirePermission('support_queue'), ctrl.addComplaintNote);

router.get('/tickets/:id', ...requirePermission('support_queue'), ctrl.getTicketDetail);
router.patch('/tickets/:id', ...requirePermission('support_queue'), ctrl.updateTicket);
router.post('/tickets/:id/reply', ...requirePermission('support_queue'), ctrl.adminReplyToTicket);
router.post('/tickets/:id/notes', ...requirePermission('support_queue'), ctrl.addTicketNote);

export default router;
