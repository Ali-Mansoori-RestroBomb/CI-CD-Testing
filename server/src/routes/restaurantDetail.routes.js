// server/src/routes/restaurantDetail.routes.js
import { Router } from 'express';
import { requirePermission } from '../middleware/auth.middleware.js';
import {
  getRestaurantDetail,
  getRestaurantTimeline,
  addInternalNote,
  getInternalNotes,
} from '../controllers/restaurantDetail.controller.js';

const router = Router({ mergeParams: true });

router.get('/detail', ...requirePermission('restaurants'), getRestaurantDetail);
router.get('/timeline', ...requirePermission('restaurants'), getRestaurantTimeline);
router.get('/notes', ...requirePermission('restaurants'), getInternalNotes);
router.post('/notes', ...requirePermission('restaurants'), addInternalNote);

export default router;
