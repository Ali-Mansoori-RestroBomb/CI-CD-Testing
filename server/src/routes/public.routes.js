import express from 'express';
import rateLimit from 'express-rate-limit';
import { validateObjectId } from '../middleware/validateObjectId.js';
import * as publicController from '../controllers/public.controller.js';
import * as uploadController from '../controllers/upload.controller.js';
import { getBusinessPage } from '../controllers/businessPage.controller.js';
import { submitTreeAnalytics } from '../controllers/qsrAi.controller.js';

const router = express.Router();
router.use(validateObjectId('restaurantId', 'entryId', 'orderId', 'groupId'));

// Brute-force guard on the 4-digit kiosk exit pin — tighter than the general
// publicLimiter wrapping all of /api/v1/public (mirrors the print-agent pair
// claim limiter's 5/min pattern in routes/pairing.routes.js).
const kioskExitPinLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests' },
});

router.post('/restaurants/:restaurantId/check-delivery', publicController.checkDelivery);
// Marketing site's live counters (orders processed / bills generated). Totals only.
router.get('/site-stats', publicController.getSiteStats);
router.get('/geocode-pincode/:pincode', publicController.geocodePincode);
router.get('/resolve-slug/:slug', publicController.resolveSlug);
router.get('/business/:slug', getBusinessPage);
router.get('/tables/resolve', publicController.resolveTable);
router.post('/tables/start-session', publicController.startTableSession);
router.post('/tables/session-ping', publicController.pingTableSession);
router.get('/restaurants/:restaurantId/menu', publicController.getPublicMenu);
router.get('/restaurants/:restaurantId/manifest', publicController.getRestaurantManifest);
router.get('/restaurants/:restaurantId/bestsellers', publicController.getBestsellers);
router.get('/restaurants/:restaurantId/menu-search', publicController.smartMenuSearch);
router.get('/restaurants/:restaurantId/waitlist-view', publicController.getWaitlistView);
router.post('/restaurants/:restaurantId/waitlist/join', publicController.joinWaitlist);
router.get('/restaurants/:restaurantId/waitlist/entry/:entryId', publicController.getMyWaitlistEntry);
router.delete('/restaurants/:restaurantId/waitlist/entry/:entryId', publicController.cancelWaitlistEntry);
router.get('/restaurants/:restaurantId/reviews/dish-summary', publicController.getDishSummary);
router.post('/restaurants/:restaurantId/customers/identify', publicController.identifyCustomer);
router.get('/restaurants/:restaurantId/customers/suggestions', publicController.getCustomerSuggestions);
router.get('/restaurants/:restaurantId/customer-history', publicController.getCustomerHistory);
router.post('/restaurants/:restaurantId/mood-suggestions', publicController.getMoodSuggestions);
router.post('/restaurants/:restaurantId/menu-chat', publicController.menuChat);
router.post('/restaurants/:restaurantId/bill-request', publicController.requestBill);
router.post('/call-staff', publicController.callStaff);
router.get('/restaurants/:restaurantId/session-status', publicController.getSessionStatus);
router.post('/restaurants/:restaurantId/session-recover', publicController.recoverSession);
router.post('/restaurants/:restaurantId/group/start', publicController.startGroup);
router.get('/restaurants/:restaurantId/group/:groupId/cart', publicController.getGroupCart);
router.post('/restaurants/:restaurantId/group/:groupId/join', publicController.joinGroup);
router.post('/restaurants/:restaurantId/group/:groupId/leave', publicController.leaveGroup);
router.post('/restaurants/:restaurantId/group/:groupId/cart', publicController.updateGroupCart);
router.get('/orders/status', publicController.getOrderStatus);
router.post('/orders/:orderId/push-subscription', publicController.savePushSubscription);
router.post('/restaurants/:restaurantId/marketing-push-subscription', publicController.saveMarketingPushSubscription);
router.post('/push-event', publicController.recordPushEvent);
router.post('/reviews', publicController.submitReview);
router.post('/complaints', publicController.submitComplaint);
router.post('/leads', publicController.submitLead);
router.post('/upload-photo', uploadController.uploadPhoto);
router.get('/restaurants/:restaurantId/resolve-counter', publicController.resolveCounter);
router.get('/restaurants/:restaurantId/kiosk-config', publicController.getKioskConfig);
router.post(
  '/restaurants/:restaurantId/kiosk/verify-exit-pin',
  kioskExitPinLimiter,
  publicController.verifyKioskExitPin
);
router.post('/restaurants/:restaurantId/tree-analytics', submitTreeAnalytics);
router.get('/orders/:orderId/queue-position', publicController.getQueuePosition);
router.post('/restaurants/:restaurantId/orders/:orderId/contact', publicController.attachOrderContact);
router.get('/restaurants/:restaurantId/ordering-flow', publicController.getOrderingFlow);
router.get('/restaurants/:restaurantId/combo-templates', publicController.getPublicComboTemplates);
router.post('/restaurants/:restaurantId/offers/validate', publicController.validateOffer);

export default router;
