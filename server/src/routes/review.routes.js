import express from 'express';
import { requireOwnerOrManager } from '../middleware/auth.middleware.js';
import { requireActivePlan } from '../middleware/planFeatures.js';
import { validateObjectId } from '../middleware/validateObjectId.js';
import * as reviewController from '../controllers/review.controller.js';

const router = express.Router();
router.use(validateObjectId('restaurantId', 'reviewId'));

router.get('/:restaurantId/reviews', requireOwnerOrManager, requireActivePlan, reviewController.listReviews);
router.patch('/:restaurantId/reviews/:reviewId', requireOwnerOrManager, requireActivePlan, reviewController.updateReview);

export default router;
