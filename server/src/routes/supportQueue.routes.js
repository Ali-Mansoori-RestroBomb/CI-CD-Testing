import express from 'express';
import { requireRootOrSupport } from '../middleware/auth.middleware.js';
import { validateObjectId } from '../middleware/validateObjectId.js';
import { injectAuditHelper } from '../middleware/adminAudit.middleware.js';
import * as ctrl from '../controllers/supportQueue.controller.js';

const router = express.Router();
router.use(injectAuditHelper);
router.use(validateObjectId('id'));

router.get('/', requireRootOrSupport, ctrl.getSupportQueue);

router.get('/complaints/:id', requireRootOrSupport, ctrl.getComplaintDetail);
router.patch('/complaints/:id', requireRootOrSupport, ctrl.updateComplaint);
router.post('/complaints/:id/notes', requireRootOrSupport, ctrl.addComplaintNote);

router.get('/tickets/:id', requireRootOrSupport, ctrl.getTicketDetail);
router.patch('/tickets/:id', requireRootOrSupport, ctrl.updateTicket);
router.post('/tickets/:id/reply', requireRootOrSupport, ctrl.adminReplyToTicket);
router.post('/tickets/:id/notes', requireRootOrSupport, ctrl.addTicketNote);

export default router;
