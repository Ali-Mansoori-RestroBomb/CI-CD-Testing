import express from 'express';
import rateLimit from 'express-rate-limit';
import { validateObjectId } from '../middleware/validateObjectId.js';
import * as marketingController from '../controllers/marketingPublic.controller.js';

const router = express.Router();
router.use(validateObjectId('restaurantId', 'reviewId'));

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

export default router;
