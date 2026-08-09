import express from 'express';
import { requirePermission } from '../middleware/auth.middleware.js';
import { setToken, setFeature, health } from '../controllers/superadmin.aggregator.controller.js';
import { rotateDynoToken } from '../controllers/superadmin.controller.js';

const router = express.Router();
router.post('/restaurants/:rid/aggregator/token', ...requirePermission('platform_health'), setToken);
router.post('/restaurants/:rid/aggregator/feature', ...requirePermission('platform_health'), setFeature);
router.get('/aggregator/health', ...requirePermission('platform_health'), health);
router.post('/restaurants/:rid/aggregator/dyno/token/rotate', ...requirePermission('platform_health'), rotateDynoToken);
export default router;
