import express from 'express';
import { requireAnyAdmin, requireRootAdmin, requireRootOrSupport, requireRootOrSales } from '../middleware/auth.middleware.js';
import { validateObjectId } from '../middleware/validateObjectId.js';
import { injectAuditHelper } from '../middleware/adminAudit.middleware.js';
import * as superadminController from '../controllers/superadmin.controller.js';
import { changeAdminPassword } from '../controllers/auth.controller.js';
import adminManagementRouter from './adminManagement.routes.js';
import restaurantDetailRouter from './restaurantDetail.routes.js';
import { getDashboard } from '../controllers/superadminDashboard.controller.js';
import supportQueueRouter from './supportQueue.routes.js';
import * as alertController from '../controllers/alert.controller.js';
import * as superadminPaymentController from '../controllers/superadminPayment.controller.js';
import * as leadController from '../controllers/lead.controller.js';

const router = express.Router();
router.use(validateObjectId('id'));
router.use(injectAuditHelper);

router.get('/dashboard', requireAnyAdmin, getDashboard);

router.get('/complaints', requireAnyAdmin, superadminController.listComplaints);
router.patch('/complaints/:id', requireAnyAdmin, superadminController.updateComplaint);
router.get('/leads', requireRootOrSales, leadController.listLeads);
router.post('/leads', requireRootOrSales, leadController.createLead);
router.get('/leads/funnel', requireRootOrSales, leadController.getFunnelMetrics);
router.get('/leads/:id', requireRootOrSales, leadController.getLeadDetail);
router.patch('/leads/:id', requireRootOrSales, leadController.updateLead);
router.patch('/leads/:id/stage', requireRootOrSales, leadController.updateStage);
router.post('/leads/:id/notes', requireRootOrSales, leadController.addNote);
router.post('/leads/:id/follow-ups', requireRootOrSales, leadController.addFollowUp);
router.patch('/leads/:id/follow-ups/:followUpId/complete', requireRootOrSales, leadController.completeFollowUp);
router.get('/restaurants', requireAnyAdmin, superadminController.listRestaurants);
router.patch('/restaurants/:id', requireAnyAdmin, superadminController.updateRestaurant);
router.post('/restaurants/:id/warn', requireAnyAdmin, superadminController.issueWarning);
router.post('/restaurants', requireAnyAdmin, superadminController.createRestaurant);
router.patch('/restaurants/:id/test-store', requireRootAdmin, superadminController.toggleTestStore);
router.use('/restaurants/:id', restaurantDetailRouter);
router.use('/support-queue', supportQueueRouter);

router.get('/alerts', requireRootOrSupport, alertController.listAlerts);
router.get('/alerts/count', requireRootOrSupport, alertController.getAlertCount);
router.patch('/alerts/:id/dismiss', requireRootOrSupport, alertController.dismissAlert);

router.get('/payments', requireAnyAdmin, superadminPaymentController.listPayments);
router.post('/payments', requireRootAdmin, superadminPaymentController.recordPayment);
router.delete('/payments/:paymentId', requireRootAdmin, superadminPaymentController.deletePayment);
router.get('/revenue', requireRootAdmin, superadminPaymentController.getRevenue);

router.patch('/admins/me/password', requireAnyAdmin, changeAdminPassword);
router.use('/admins', adminManagementRouter);

export default router;
