import express from 'express';
import { requireSuperadmin } from '../middleware/auth.middleware.js';
import { validateObjectId } from '../middleware/validateObjectId.js';
import * as superadminController from '../controllers/superadmin.controller.js';

const router = express.Router();
router.use(validateObjectId('id'));

router.get('/complaints', requireSuperadmin, superadminController.listComplaints);
router.patch('/complaints/:id', requireSuperadmin, superadminController.updateComplaint);
router.get('/leads', requireSuperadmin, superadminController.listLeads);
router.patch('/leads/:id', requireSuperadmin, superadminController.updateLead);
router.get('/restaurants', requireSuperadmin, superadminController.listRestaurants);
router.patch('/restaurants/:id', requireSuperadmin, superadminController.updateRestaurant);
router.post('/restaurants/:id/warn', requireSuperadmin, superadminController.issueWarning);
router.post('/restaurants', requireSuperadmin, superadminController.createRestaurant);

export default router;
