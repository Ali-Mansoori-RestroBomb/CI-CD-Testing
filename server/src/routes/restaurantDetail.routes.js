// server/src/routes/restaurantDetail.routes.js
import { Router } from 'express';
import { requireAnyAdmin, requireRootOrSupport } from '../middleware/auth.middleware.js';
import {
  getRestaurantDetail,
  getRestaurantTimeline,
  addInternalNote,
  getInternalNotes,
} from '../controllers/restaurantDetail.controller.js';

const router = Router({ mergeParams: true });

router.get('/detail', requireAnyAdmin, getRestaurantDetail);
router.get('/timeline', requireAnyAdmin, getRestaurantTimeline);
router.get('/notes', requireRootOrSupport, getInternalNotes);
router.post('/notes', requireRootOrSupport, addInternalNote);

export default router;
