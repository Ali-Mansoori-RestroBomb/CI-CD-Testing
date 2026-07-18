import express from 'express';
import rateLimit from 'express-rate-limit';
import { validateObjectId } from '../middleware/validateObjectId.js';
import * as marketingController from '../controllers/marketingPublic.controller.js';

const router = express.Router();
router.use(validateObjectId('restaurantId', 'reviewId', 'eventId'));

/** Mirrors the print-agent pair-claim 5/min pattern (routes/pairing.routes.js). */
const followClaimLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests' },
});

router.get('/restaurants/:restaurantId/marketing/config', marketingController.getMarketingConfig);
router.post('/restaurants/:restaurantId/marketing/scan', marketingController.recordScan);
router.post(
  '/restaurants/:restaurantId/marketing/follow/claim',
  followClaimLimiter,
  marketingController.claimFollowReward
);
router.get('/restaurants/:restaurantId/marketing/vouchers', marketingController.listVouchers);

/** 5 generations per hour per IP — abuse control on the public AI endpoint (spec, cost envelope). */
const reviewGenerateLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests, please try later' },
});

router.post(
  '/restaurants/:restaurantId/marketing/review/generate',
  reviewGenerateLimiter,
  marketingController.generateReview
);
router.post('/restaurants/:restaurantId/marketing/review/:reviewId/submit', marketingController.submitReview);
router.post(
  '/restaurants/:restaurantId/marketing/review/:reviewId/shayari',
  reviewGenerateLimiter,
  marketingController.shayariReview
);
router.get('/restaurants/:restaurantId/marketing/events/:eventId', marketingController.getEvent);
router.post(
  '/restaurants/:restaurantId/marketing/events/:eventId/rsvp',
  followClaimLimiter,
  marketingController.rsvpEvent
);
router.post('/restaurants/:restaurantId/marketing/catering-lead', followClaimLimiter, marketingController.cateringLead);

export default router;
