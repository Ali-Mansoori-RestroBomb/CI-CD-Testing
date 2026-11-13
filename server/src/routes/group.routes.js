import { Router } from 'express';
import { authenticate, requireGroupContext } from '../middleware/auth.middleware.js';
import { enforceGroupPermissions, requireChainOwner } from '../middleware/groupPermissions.middleware.js';
import * as groupIncentives from '../controllers/groupOpsIncentives.controller.js';
import { listGroupTasks, createGroupTask, getGroupCompliance, createGroupAward, listGroupAwards, listBranchStaff, reviewGroupTask, updateGroupTask } from '../controllers/groupOperations.controller.js';
import { getGroupMe, enterBranch, getGroupSummary, resumeGroup, getGroupSalesReport, getGroupSalesReportByType, getGroupExpenseReport, getGroupDiscountsReport, getGroupOffers, getGroupOffersReport, createGroupOffers, toggleGroupOffers, getGroupOfferItems, previewGroupOfferMatch, getGroupLeaderboard, getGroupPaymentsReport, exportGroupReport } from '../controllers/group.controller.js';
import { getGroupPnl, getGroupGst, getGroupCash, getGroupApprovals, actGroupApproval } from '../controllers/groupFinance.controller.js';
import {
  listChainSuppliers, getSuggestions, createChainSupplier, updateChainSupplier, getChainStatement,
  previewChainPayment, createChainPayment, voidChainPayment, applyChainAdvance, getChainPurchases,
} from '../controllers/groupSupplierCredit.controller.js';
import * as groupTarget from '../controllers/groupTarget.controller.js';
import * as groupTeam from '../controllers/groupTeam.controller.js';
import * as groupMarketing from '../controllers/groupMarketing.controller.js';
import * as groupBills from '../controllers/groupBills.controller.js';
import { validateObjectId } from '../middleware/validateObjectId.js';

const router = Router();

/**
 * A malformed id is a 400, not a 500.
 *
 * Without this, `/group/members/not-an-id` reaches Mongoose, throws a
 * CastError, and surfaces as a server error plus Sentry noise — on a screen a
 * customer is looking at. `:rid` covers branch entry, `:mid` the Team routes.
 * The superadmin router has carried the same guard since it was written.
 */
router.use(validateObjectId('rid', 'mid', 'tid', 'id'));

/**
 * Every chain-console route runs the same three gates, in this order:
 * authenticate (who are you) → requireGroupContext (are you in this chain)
 * → enforceGroupPermissions (which parts of it).
 *
 * The order is load-bearing: enforceGroupPermissions reads req.user, which
 * only exists once authenticate has run. Mounting it with `router.use` would
 * put it BEFORE these per-route gates, leaving req.user undefined so the
 * middleware falls through its first line and enforces nothing — installed
 * but silent. viewOnly.middleware.js documents the same trap.
 */
const chainGate = [authenticate, requireGroupContext, enforceGroupPermissions];

router.get('/group/me', ...chainGate, getGroupMe);
// Any chain identity, owner or executive, changing their own password.
// Not on ownerGate: an executive must be able to replace the password their
// owner typed for them.
router.post('/group/me/password', ...chainGate, groupTeam.changeMyPassword);
// Web push for the caller's own device; the member comes from the token only.
router.post('/group/me/push-subscribe', ...chainGate, groupTeam.subscribeMyPush);
router.post('/group/me/push-unsubscribe', ...chainGate, groupTeam.unsubscribeMyPush);
router.post('/group/branches/:rid/enter', ...chainGate, enterBranch);
router.get('/group/summary', ...chainGate, getGroupSummary);
router.get('/group/reports/sales', ...chainGate, getGroupSalesReportByType);
router.get('/group/reports/sales/:type', ...chainGate, getGroupSalesReportByType);
router.get('/group/reports/expenses', ...chainGate, getGroupExpenseReport);
router.get('/group/reports/discounts', ...chainGate, getGroupDiscountsReport);
router.get('/group/reports/offers', ...chainGate, getGroupOffersReport);
router.get('/group/reports/leaderboard', ...chainGate, getGroupLeaderboard);
router.get('/group/reports/payments', ...chainGate, getGroupPaymentsReport);
router.get('/group/reports/export/:report', ...chainGate, exportGroupReport);

/**
 * Operations. Declared in groupModules.js in the SAME commit as these routes —
 * the governance guard computes the hollow set from the live router and
 * compares it against the module list in both directions, so a module without
 * a route (or a route without a module) fails the build.
 */
router.get('/group/operations/tasks', ...chainGate, listGroupTasks);
router.post('/group/operations/tasks', ...chainGate, createGroupTask);
router.get('/group/operations/compliance', ...chainGate, getGroupCompliance);
router.get('/group/operations/awards', ...chainGate, listGroupAwards);
router.get('/group/operations/staff', ...chainGate, listBranchStaff);
router.patch('/group/operations/tasks/:taskId', ...chainGate, updateGroupTask);
router.post('/group/operations/tasks/:taskId/review', ...chainGate, reviewGroupTask);
router.post('/group/operations/awards', ...chainGate, createGroupAward);
// Incentive rules and cases. Reads ride the `rules` / `cases` segments; every
// write needs the full `operations` grant (canAccessGroupPath's write rule).
router.get('/group/operations/rules', ...chainGate, groupIncentives.listGroupRules);
router.post('/group/operations/rules', ...chainGate, groupIncentives.createGroupRule);
router.patch('/group/operations/rules/:ruleId', ...chainGate, validateObjectId('ruleId'), groupIncentives.updateGroupRule);
router.get('/group/operations/cases', ...chainGate, groupIncentives.listGroupCases);
router.get('/group/operations/people', ...chainGate, groupIncentives.listGroupPeople(false));
router.get('/group/operations/people.csv', ...chainGate, groupIncentives.listGroupPeople(true));
router.post('/group/operations/cases/:caseId/decide', ...chainGate, validateObjectId('caseId'), groupIncentives.decideGroupCase);
router.post('/group/operations/cases/:caseId/reverse', ...chainGate, validateObjectId('caseId'), groupIncentives.reverseGroupCase);
router.get('/group/offers', ...chainGate, getGroupOffers);
router.post('/group/offers', ...chainGate, createGroupOffers);
router.patch('/group/offers/toggle', ...chainGate, toggleGroupOffers);
// The chain console could not read a branch menu before this — the offer form
// needs dishes to pick from. Names picked here are what travel back on create.
router.get('/group/offers/items', ...chainGate, getGroupOfferItems);
// Writes nothing, but must be a POST — the dish-name list is too long for a
// query string. See the matching action-key entry in config/groupModules.js.
router.post('/group/offers/resolve-preview', ...chainGate, previewGroupOfferMatch);

/**
 * The chain owner's Team screen. Two independent gates: OWNER_ONLY in
 * groupModules refuses executives by path, requireChainOwner refuses them by
 * identity. `/meta` sits UNDER /group/members on purpose — a sibling like
 * /group/members-meta would match neither the OWNER_ONLY regex nor the drift
 * guard, and would ship ungoverned.
 */
const ownerGate = [...chainGate, requireChainOwner];
router.get('/group/members/meta', ...ownerGate, groupTeam.getTeamMeta);
router.get('/group/members', ...ownerGate, groupTeam.listMyMembers);
router.post('/group/members', ...ownerGate, groupTeam.createMyMember);
router.patch('/group/members/:mid', ...ownerGate, groupTeam.updateMyMember);
router.delete('/group/members/:mid', ...ownerGate, groupTeam.deactivateMyMember);
router.post('/group/members/:mid/reactivate', ...ownerGate, groupTeam.reactivateMyMember);
router.post('/group/members/:mid/reset-password', ...ownerGate, groupTeam.resetMyMemberPassword);
router.get('/group/history', ...ownerGate, groupTeam.listMyHistory);

// No requireGroupContext: this is how a branch session returns to the chain
// console, so the caller is not in group context yet. /group/resume is on the
// always-allowed list, so the permission gate passes it through regardless.
router.post('/group/resume', authenticate, enforceGroupPermissions, resumeGroup);
router.get('/group/finance/pnl', ...chainGate, getGroupPnl);
router.get('/group/finance/gst', ...chainGate, getGroupGst);
router.get('/group/finance/cash', ...chainGate, getGroupCash);
router.get('/group/finance/approvals', ...chainGate, getGroupApprovals);
router.post('/group/finance/approvals/:rid/:expenseId', ...chainGate, actGroupApproval);

// Targets. Reads and proposals ride the `finance` module — a CFO holding it is
// exactly who should reach these. The owner-only half is mounted below.
router.get('/group/finance/targets', ...chainGate, groupTarget.listTargets);
router.put('/group/finance/targets', ...chainGate, groupTarget.upsertTarget);

// Supplier credit — reads ride `finance`; writes need finance:approve (groupModules).
router.get('/group/finance/chain-suppliers', ...chainGate, listChainSuppliers);
router.get('/group/finance/chain-suppliers/suggestions', ...chainGate, getSuggestions);
router.post('/group/finance/chain-suppliers', ...chainGate, createChainSupplier);
router.patch('/group/finance/chain-suppliers/:id', ...chainGate, updateChainSupplier);
router.get('/group/finance/chain-suppliers/:id/statement', ...chainGate, getChainStatement);
router.post('/group/finance/supplier-payments/preview', ...chainGate, previewChainPayment);
router.post('/group/finance/supplier-payments', ...chainGate, createChainPayment);
router.post('/group/finance/supplier-payments/:id/void', ...chainGate, voidChainPayment);
router.post('/group/finance/supplier-payments/:id/apply-advance', ...chainGate, applyChainAdvance);
router.get('/group/finance/purchases', ...chainGate, getChainPurchases);

// Owner-only, two independent gates: OWNER_ONLY in groupModules refuses
// executives by path, requireChainOwner refuses them by identity.
router.post('/group/finance/targets/:tid/decision', ...ownerGate, groupTarget.decideTarget);
router.delete('/group/finance/targets/:tid', ...ownerGate, groupTarget.deleteTarget);

// Marketing reads. On chainGate, not ownerGate — unlike member management and
// history, this is delegable work: a CMO holding the `marketing` tick is
// exactly who should reach these.
router.get('/group/marketing/reviews', ...chainGate, groupMarketing.listChainReviews);
router.get('/group/marketing/leads', ...chainGate, groupMarketing.listChainLeads);
router.get('/group/marketing/stats', ...chainGate, groupMarketing.getChainMarketingStats);
router.get('/group/marketing/status', ...chainGate, groupMarketing.getBranchMarketingStatus);

// Utility bills across branches. Bare `bills` is Full; `bills:pay` and
// `bills:manage` are the narrower write ticks (groupModules.js). The
// controller re-checks the branch (in the group, full access, flag on) on
// every write. Ids are validated per route: the router-level validateObjectId
// above runs before any route has matched, when req.params is still empty.
const billIds = validateObjectId('rid', 'id', 'tid');
router.get('/group/bills', ...chainGate, groupBills.listGroupBills);
router.get('/group/bills/attention', ...chainGate, groupBills.groupBillsAttention);
router.post('/group/bills/:rid/templates', ...chainGate, billIds, groupBills.createGroupBillTemplate);
router.patch('/group/bills/:rid/templates/:tid', ...chainGate, billIds, groupBills.updateGroupBillTemplate);
router.post('/group/bills/:rid/templates/:tid/archive', ...chainGate, billIds, groupBills.archiveGroupBillTemplate);
router.patch('/group/bills/:rid/occurrences/:id', ...chainGate, billIds, groupBills.patchGroupBillOccurrence);
router.post('/group/bills/:rid/occurrences/:id/pay', ...chainGate, billIds, groupBills.payGroupBillOccurrence);
router.post('/group/bills/:rid/occurrences/:id/unpay', ...chainGate, billIds, groupBills.unpayGroupBillOccurrence);
router.post('/group/bills/:rid/occurrences/:id/skip', ...chainGate, billIds, groupBills.skipGroupBillOccurrence);

export default router;
