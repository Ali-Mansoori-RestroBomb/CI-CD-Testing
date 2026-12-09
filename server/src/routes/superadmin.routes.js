import express from 'express';
import rateLimit from 'express-rate-limit';
import { requirePermission } from '../middleware/auth.middleware.js';
import { requireRestaurantsOrCreator } from '../middleware/creatorOrPermission.js';
import { validateObjectId } from '../middleware/validateObjectId.js';
import { injectAuditHelper } from '../middleware/adminAudit.middleware.js';
import * as superadminController from '../controllers/superadmin.controller.js';
import { changeAdminPassword } from '../controllers/auth.controller.js';
import adminManagementRouter from './adminManagement.routes.js';
import restaurantDetailRouter from './restaurantDetail.routes.js';
import menuExtractionRouter from './menuExtraction.routes.js';
import { getDashboard } from '../controllers/superadminDashboard.controller.js';
import supportQueueRouter from './supportQueue.routes.js';
import supportChatAdminRouter from './supportChat.admin.routes.js';
import * as alertController from '../controllers/alert.controller.js';
import * as superadminPaymentController from '../controllers/superadminPayment.controller.js';
import * as leadController from '../controllers/lead.controller.js';
import { getSystemHealth } from '../controllers/systemHealth.controller.js';
import { globalSearch } from '../controllers/superadminSearch.controller.js';
import * as finderInsights from '../controllers/finderInsights.controller.js';
import * as groupAdmin from '../controllers/groupAdmin.controller.js';
import * as groupOwners from '../controllers/groupOwners.controller.js';
import * as marketingKitAdmin from '../controllers/marketingKit.superadmin.controller.js';
import * as quickOnboarding from '../controllers/quickOnboarding.controller.js';

const router = express.Router();
router.use(validateObjectId('id'));
router.use(injectAuditHelper);

router.get('/dashboard', ...requirePermission('dashboard'), getDashboard);

router.get('/complaints', ...requirePermission('complaints'), superadminController.listComplaints);
router.patch('/complaints/:id', ...requirePermission('complaints'), superadminController.updateComplaint);

router.get('/leads', ...requirePermission('leads'), leadController.listLeads);
router.post('/leads', ...requirePermission('leads'), leadController.createLead);
router.get('/leads/funnel', ...requirePermission('leads'), leadController.getFunnelMetrics);
router.get('/leads/:id', ...requirePermission('leads'), leadController.getLeadDetail);
router.patch('/leads/:id', ...requirePermission('leads'), leadController.updateLead);
router.patch('/leads/:id/stage', ...requirePermission('leads'), leadController.updateStage);
router.post('/leads/:id/notes', ...requirePermission('leads'), leadController.addNote);
router.post('/leads/:id/follow-ups', ...requirePermission('leads'), leadController.addFollowUp);
router.patch('/leads/:id/follow-ups/:followUpId/complete', ...requirePermission('leads'), leadController.completeFollowUp);

router.get('/restaurants', ...requirePermission('restaurants'), superadminController.listRestaurants);
router.patch('/restaurants/:id', ...requirePermission('restaurants'), superadminController.updateRestaurant);
router.post('/restaurants/:id/warn', ...requirePermission('restaurants'), superadminController.issueWarning);

router.get('/groups', ...requirePermission('restaurants'), groupAdmin.listGroups);
router.post('/groups', ...requirePermission('restaurants'), groupAdmin.createGroup);
router.get('/groups/:id', ...requirePermission('restaurants'), groupAdmin.getGroup);
router.patch('/groups/:id', ...requirePermission('restaurants'), groupAdmin.updateGroup);
router.post('/groups/:id/branches', ...requirePermission('restaurants'), groupAdmin.attachBranch);
router.patch('/groups/:id/branches/:rid', ...requirePermission('restaurants'), groupAdmin.updateBranchAccess);
router.delete('/groups/:id/branches/:rid', ...requirePermission('restaurants'), groupAdmin.detachBranch);
// Chain executives. Superadmin and the chain's owners (via /group/members) manage them.
router.get('/groups/:id/members', ...requirePermission('restaurants'), groupAdmin.listMembers);
router.post('/groups/:id/members', ...requirePermission('restaurants'), groupAdmin.createMember);
router.patch('/groups/:id/members/:mid', ...requirePermission('restaurants'), groupAdmin.updateMember);
router.delete('/groups/:id/members/:mid', ...requirePermission('restaurants'), groupAdmin.deactivateMember);
router.post('/groups/:id/members/:mid/reactivate', ...requirePermission('restaurants'), groupAdmin.reactivateMember);
router.post('/groups/:id/members/:mid/reset-password', ...requirePermission('restaurants'), groupAdmin.resetMemberPassword);
router.get('/group-role-presets/:key', ...requirePermission('restaurants'), groupAdmin.getRolePreset);
// Instant onboarding. Mints working logins, so: rate-limited per admin, audited
// in the controller. `onboarding` (Sales) or `restaurants` admits.
// Must stay above `/restaurants/:id` routers so `quick` is not read as an id.
const quickCreateLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 20,
  keyGenerator: (req) => `quick:${req.user?.id || req.ip}`,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many stores created in the last hour. Try again later.' },
});
router.post('/restaurants/quick', ...requirePermission('onboarding', 'restaurants'), quickCreateLimiter, quickOnboarding.quickCreate);
router.get('/restaurants/quick/:id/status', ...requirePermission('onboarding', 'restaurants'), quickOnboarding.quickStatus);

// Chain OWNERS — superadmin only; there is no chain-side equivalent (spec 2026-10-04).
router.get('/groups/:id/owners', ...requirePermission('restaurants'), groupOwners.listGroupOwners);
router.post('/groups/:id/owners', ...requirePermission('restaurants'), groupOwners.createGroupOwner);
router.patch('/groups/:id/owners/:oid', validateObjectId('oid'), ...requirePermission('restaurants'), groupOwners.updateGroupOwner);
router.delete('/groups/:id/owners/:oid', validateObjectId('oid'), ...requirePermission('restaurants'), groupOwners.deactivateGroupOwner);
router.post('/groups/:id/owners/:oid/reactivate', validateObjectId('oid'), ...requirePermission('restaurants'), groupOwners.reactivateGroupOwner);
router.post('/groups/:id/owners/:oid/reset-password', validateObjectId('oid'), ...requirePermission('restaurants'), groupOwners.resetGroupOwnerPassword);
router.post('/restaurants', ...requirePermission('restaurants'), superadminController.createRestaurant);
router.post('/marketing-kits', ...requirePermission('restaurants'), marketingKitAdmin.createMarketingKit);
router.get('/marketing-kits/hot-leads', ...requirePermission('restaurants'), marketingKitAdmin.getHotLeads);
router.get('/marketing-kits/:restaurantId/readiness', validateObjectId('restaurantId'), ...requirePermission('restaurants'), marketingKitAdmin.getMarketingKitReadiness);
router.get('/marketing-kits/:restaurantId/qr-pdfs', validateObjectId('restaurantId'), ...requireRestaurantsOrCreator('restaurantId'), marketingKitAdmin.getMarketingKitQrPdf);
router.patch('/restaurants/:id/test-store', ...requirePermission('admin_management'), superadminController.toggleTestStore);
// Creator-or-`restaurants` follow-ups on a store. Above the `/restaurants/:id`
// routers so those cannot shadow them.
router.post('/restaurants/:restaurantId/reset-owner-password', validateObjectId('restaurantId'), ...requireRestaurantsOrCreator('restaurantId'), injectAuditHelper, quickOnboarding.resetOwnerPassword);
router.get('/restaurants/:restaurantId/table-qrs.pdf', validateObjectId('restaurantId'), ...requireRestaurantsOrCreator('restaurantId'), quickOnboarding.tableQrsPdf);
router.use('/restaurants/:id/menu-extractions', menuExtractionRouter);
router.use('/restaurants/:id', restaurantDetailRouter);
router.use('/support-queue', supportQueueRouter);
router.use('/support-chat', supportChatAdminRouter);

router.get('/alerts', ...requirePermission('alerts'), alertController.listAlerts);
router.get('/alerts/count', ...requirePermission('alerts'), alertController.getAlertCount);
router.patch('/alerts/:id/dismiss', ...requirePermission('alerts'), alertController.dismissAlert);

router.get('/payments', ...requirePermission('payments'), superadminPaymentController.listPayments);
router.post('/payments', ...requirePermission('payments'), superadminPaymentController.recordPayment);
router.delete('/payments/:paymentId', ...requirePermission('payments'), superadminPaymentController.deletePayment);
router.get('/revenue', ...requirePermission('revenue'), superadminPaymentController.getRevenue);

router.get('/finder/overview',          ...requirePermission('finder_analytics'), finderInsights.overview);
router.get('/finder/demand-gap',        ...requirePermission('finder_analytics'), finderInsights.demandGap);
router.get('/finder/restaurant-demand', ...requirePermission('finder_analytics'), finderInsights.restaurantDemand);
router.get('/finder/search-intel',      ...requirePermission('finder_analytics'), finderInsights.searchIntel);
router.get('/finder/concierge-group',   ...requirePermission('finder_analytics'), finderInsights.conciergeGroup);
router.get('/finder/funnel',             ...requirePermission('finder_analytics'), finderInsights.funnel);
router.get('/finder/receipt-funnel',     ...requirePermission('finder_analytics'), finderInsights.receiptFunnel);
router.get('/finder/area-trend',         ...requirePermission('finder_analytics'), finderInsights.areaTrend);
router.get('/finder/push/stats',         ...requirePermission('finder_analytics'), finderInsights.pushStats);
router.post('/finder/push/broadcast',    ...requirePermission('finder_analytics'), finderInsights.pushBroadcast);

router.get('/system-health', ...requirePermission('platform_health'), getSystemHealth);
// requirePermission passes on ANY listed key (auth.middleware.js `perms.some(...)`), so
// this widens who may CALL search to every role that owns at least one searchable
// category — without widening what anyone GETS: per-category filtering inside
// globalSearch still decides that. Without this, an admin granted e.g. only
// `support_queue` (no `dashboard`) would get a blanket 403 and could not search the
// one category they actually own.
router.get('/search', ...requirePermission('dashboard', 'restaurants', 'support_queue', 'leads'), globalSearch);
router.patch('/admins/me/password', ...requirePermission('dashboard'), changeAdminPassword);
router.use('/admins', adminManagementRouter);

export default router;
