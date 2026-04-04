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

const router = express.Router();
router.use(validateObjectId('id'));
router.use(injectAuditHelper);

router.get('/dashboard', requireAnyAdmin, getDashboard);

router.get('/complaints', requireAnyAdmin, superadminController.listComplaints);
router.patch('/complaints/:id', requireAnyAdmin, superadminController.updateComplaint);
router.get('/leads', requireAnyAdmin, superadminController.listLeads);
router.patch('/leads/:id', requireAnyAdmin, superadminController.updateLead);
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

router.patch('/admins/me/password', requireAnyAdmin, changeAdminPassword);
router.use('/admins', adminManagementRouter);

export default router;
