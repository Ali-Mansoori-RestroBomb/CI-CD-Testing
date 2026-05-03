import express from 'express';
import { requireSuperadmin } from '../middleware/auth.middleware.js';
import { setToken, setFeature, health } from '../controllers/superadmin.aggregator.controller.js';
import { rotateDynoToken } from '../controllers/superadmin.controller.js';

const router = express.Router();
router.use(requireSuperadmin);
router.post('/restaurants/:rid/aggregator/token', setToken);
router.post('/restaurants/:rid/aggregator/feature', setFeature);
router.get('/aggregator/health', health);
router.post('/restaurants/:rid/aggregator/dyno/token/rotate', rotateDynoToken);
export default router;
