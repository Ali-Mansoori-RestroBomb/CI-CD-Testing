import { Router } from 'express';
import { authenticate, requireGroupContext } from '../middleware/auth.middleware.js';
import { getGroupMe, enterBranch, getGroupSummary, resumeGroup, getGroupSalesReport, getGroupExpenseReport, getGroupOffers, createGroupOffers, toggleGroupOffers } from '../controllers/group.controller.js';

const router = Router();

router.get('/group/me', authenticate, requireGroupContext, getGroupMe);
router.post('/group/branches/:rid/enter', authenticate, requireGroupContext, enterBranch);
router.get('/group/summary', authenticate, requireGroupContext, getGroupSummary);
router.get('/group/reports/sales', authenticate, requireGroupContext, getGroupSalesReport);
router.get('/group/reports/expenses', authenticate, requireGroupContext, getGroupExpenseReport);
router.get('/group/offers', authenticate, requireGroupContext, getGroupOffers);
router.post('/group/offers', authenticate, requireGroupContext, createGroupOffers);
router.patch('/group/offers/toggle', authenticate, requireGroupContext, toggleGroupOffers);
router.post('/group/resume', authenticate, resumeGroup);

export default router;
