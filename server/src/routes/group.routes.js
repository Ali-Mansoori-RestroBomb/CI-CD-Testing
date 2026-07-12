import { Router } from 'express';
import { authenticate, requireGroupContext } from '../middleware/auth.middleware.js';
import { getGroupMe, enterBranch, getGroupSummary, resumeGroup, getGroupSalesReport, getGroupSalesReportByType, getGroupExpenseReport, getGroupDiscountsReport, getGroupOffers, getGroupOffersReport, createGroupOffers, toggleGroupOffers, getGroupLeaderboard, getGroupPaymentsReport, exportGroupReport } from '../controllers/group.controller.js';
import { getGroupPnl, getGroupGst, getGroupCash, getGroupApprovals, actGroupApproval } from '../controllers/groupFinance.controller.js';

const router = Router();

router.get('/group/me', authenticate, requireGroupContext, getGroupMe);
router.post('/group/branches/:rid/enter', authenticate, requireGroupContext, enterBranch);
router.get('/group/summary', authenticate, requireGroupContext, getGroupSummary);
router.get('/group/reports/sales', authenticate, requireGroupContext, getGroupSalesReportByType);
router.get('/group/reports/sales/:type', authenticate, requireGroupContext, getGroupSalesReportByType);
router.get('/group/reports/expenses', authenticate, requireGroupContext, getGroupExpenseReport);
router.get('/group/reports/discounts', authenticate, requireGroupContext, getGroupDiscountsReport);
router.get('/group/reports/offers', authenticate, requireGroupContext, getGroupOffersReport);
router.get('/group/reports/leaderboard', authenticate, requireGroupContext, getGroupLeaderboard);
router.get('/group/reports/payments', authenticate, requireGroupContext, getGroupPaymentsReport);
router.get('/group/reports/export/:report', authenticate, requireGroupContext, exportGroupReport);
router.get('/group/offers', authenticate, requireGroupContext, getGroupOffers);
router.post('/group/offers', authenticate, requireGroupContext, createGroupOffers);
router.patch('/group/offers/toggle', authenticate, requireGroupContext, toggleGroupOffers);
router.post('/group/resume', authenticate, resumeGroup);
router.get('/group/finance/pnl', authenticate, requireGroupContext, getGroupPnl);
router.get('/group/finance/gst', authenticate, requireGroupContext, getGroupGst);
router.get('/group/finance/cash', authenticate, requireGroupContext, getGroupCash);
router.get('/group/finance/approvals', authenticate, requireGroupContext, getGroupApprovals);
router.post('/group/finance/approvals/:rid/:expenseId', authenticate, requireGroupContext, actGroupApproval);

export default router;
