import express from 'express';
import { requireOwnerOrManager, requireBilling } from '../middleware/auth.middleware.js';
import { requireActivePlan, requirePlanFeature } from '../middleware/planFeatures.js';
import { validateObjectId } from '../middleware/validateObjectId.js';
import * as marketingController from '../controllers/marketing.controller.js';
import * as googleBusinessController from '../controllers/googleBusiness.controller.js';

const router = express.Router();
router.use(validateObjectId('restaurantId'));

const gate = [requireOwnerOrManager, requireActivePlan, requirePlanFeature('marketingKit')];
/** Redeem screen is used by counter staff too (cashier/supervisor). */
const redeemGate = [requireBilling, requireActivePlan, requirePlanFeature('marketingKit')];

router.get('/:restaurantId/marketing/stats', ...gate, marketingController.getStats);
router.get('/:restaurantId/marketing/qr-pdf', ...gate, marketingController.getQrPdf);
router.get('/:restaurantId/marketing/google-health', ...gate, marketingController.googleHealth);
router.get('/:restaurantId/marketing/attribution', ...gate, marketingController.attribution);
router.get('/:restaurantId/marketing/reviews', ...gate, marketingController.listReviews);
router.post('/:restaurantId/marketing/reviews/reply-draft', ...gate, marketingController.replyDraft);
router.get('/:restaurantId/marketing/vouchers/:code', ...redeemGate, marketingController.lookupVoucher);
router.post('/:restaurantId/marketing/vouchers/:code/redeem', ...redeemGate, marketingController.redeemVoucher);
router.patch('/:restaurantId/marketing/settings', ...gate, marketingController.patchSettings);
router.put('/:restaurantId/marketing/special', ...gate, marketingController.putSpecial);
router.post('/:restaurantId/marketing/google/refresh', ...gate, marketingController.googleRefresh);
// Google Business Profile OAuth connection (owner-scoped; ownership re-asserted in the controller)
router.get('/:restaurantId/marketing/google/connect', ...gate, googleBusinessController.connect);
router.get('/:restaurantId/marketing/google/status', ...gate, googleBusinessController.status);
router.get('/:restaurantId/marketing/google/locations', ...gate, googleBusinessController.locations);
router.post('/:restaurantId/marketing/google/link-location', ...gate, googleBusinessController.linkLocation);
router.post('/:restaurantId/marketing/google/disconnect', ...gate, googleBusinessController.disconnect);
router.post('/:restaurantId/marketing/upgrade-request', ...gate, marketingController.upgradeRequest);
router.get('/:restaurantId/marketing/broadcasts', ...gate, marketingController.listBroadcasts);
router.post('/:restaurantId/marketing/broadcasts/draft', ...gate, marketingController.draftBroadcast);
router.post('/:restaurantId/marketing/broadcasts', ...gate, marketingController.createBroadcast);
router.get('/:restaurantId/marketing/social', ...gate, marketingController.getContentPlan);
router.post('/:restaurantId/marketing/social/generate', ...gate, marketingController.generateContentPlan);
router.patch('/:restaurantId/marketing/social/posts/:index', ...gate, marketingController.markPostDone);
router.get('/:restaurantId/marketing/today', ...gate, marketingController.todaysMove);
router.get('/:restaurantId/marketing/competitors', ...gate, marketingController.competitorRadar);
router.post('/:restaurantId/marketing/events', ...gate, marketingController.createEvent);
router.get('/:restaurantId/marketing/events', ...gate, marketingController.listEvents);
router.get('/:restaurantId/marketing/events/:eventId/poster-pdf', ...gate, marketingController.eventPosterPdf);
router.post('/:restaurantId/marketing/events/:eventId/announce', ...gate, marketingController.announceEvent);
router.get('/:restaurantId/marketing/catering-leads', ...gate, marketingController.listCateringLeads);
router.patch('/:restaurantId/marketing/catering-leads/:leadId', ...gate, marketingController.updateCateringLead);

export default router;
