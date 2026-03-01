import express from 'express';
import { validateObjectId } from '../middleware/validateObjectId.js';
import * as publicController from '../controllers/public.controller.js';
import * as uploadController from '../controllers/upload.controller.js';

const router = express.Router();
router.use(validateObjectId('restaurantId', 'entryId', 'orderId', 'groupId'));

router.get('/tables/resolve', publicController.resolveTable);
router.post('/tables/start-session', publicController.startTableSession);
router.get('/restaurants/:restaurantId/menu', publicController.getPublicMenu);
router.get('/restaurants/:restaurantId/bestsellers', publicController.getBestsellers);
router.get('/restaurants/:restaurantId/menu-search', publicController.smartMenuSearch);
router.get('/restaurants/:restaurantId/waitlist-view', publicController.getWaitlistView);
router.post('/restaurants/:restaurantId/waitlist/join', publicController.joinWaitlist);
router.get('/restaurants/:restaurantId/waitlist/entry/:entryId', publicController.getMyWaitlistEntry);
router.delete('/restaurants/:restaurantId/waitlist/entry/:entryId', publicController.cancelWaitlistEntry);
router.get('/restaurants/:restaurantId/reviews/dish-summary', publicController.getDishSummary);
router.post('/restaurants/:restaurantId/customers/identify', publicController.identifyCustomer);
router.get('/restaurants/:restaurantId/customers/suggestions', publicController.getCustomerSuggestions);
router.post('/restaurants/:restaurantId/mood-suggestions', publicController.getMoodSuggestions);
router.post('/restaurants/:restaurantId/menu-chat', publicController.menuChat);
router.post('/restaurants/:restaurantId/bill-request', publicController.requestBill);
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
router.post('/reviews', publicController.submitReview);
router.post('/complaints', publicController.submitComplaint);
router.post('/leads', publicController.submitLead);
router.post('/upload-photo', uploadController.uploadPhoto);

export default router;
