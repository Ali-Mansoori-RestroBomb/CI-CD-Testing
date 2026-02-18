import express from 'express';
import { requireOwnerOrManager } from '../middleware/auth.middleware.js';
import { requireActivePlan } from '../middleware/planFeatures.js';
import * as reviewController from '../controllers/review.controller.js';

const router = express.Router();

router.get('/:restaurantId/reviews', requireOwnerOrManager, requireActivePlan, reviewController.listReviews);
router.patch('/:restaurantId/reviews/:reviewId', requireOwnerOrManager, requireActivePlan, reviewController.updateReview);

export default router;
