import express from 'express';
import { requireOwnerOrManager } from '../middleware/auth.middleware.js';
import { requireActivePlan, requirePlanFeature } from '../middleware/planFeatures.js';
import {
  getStatus, connect, testConnection, getCatalog,
  pause, resume, syncHistory, listAlerts, dismissAlert,
} from '../controllers/aggregator.controller.js';

const router = express.Router({ mergeParams: true });

// Scope every route to the caller's own restaurant.
function requireOwnRestaurant(req, res, next) {
  if (String(req.user?.restaurantId) !== String(req.params.rid)) {
    return res.status(403).json({ error: 'Forbidden' });
  }
  next();
}

router.use(requireOwnerOrManager, requireOwnRestaurant, requireActivePlan, requirePlanFeature('aggregatorSync'));

router.get('/status', getStatus);
router.post('/connect', connect);
router.post('/test/:vendor', testConnection);
router.get('/catalog/:vendor', getCatalog);
router.post('/pause/:vendor', pause);
router.post('/resume/:vendor', resume);
router.post('/sync-history', syncHistory);
router.get('/alerts', listAlerts);
router.post('/alerts/:id/dismiss', dismissAlert);

export default router;
