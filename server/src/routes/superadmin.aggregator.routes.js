import express from 'express';
import { requireSuperadmin } from '../middleware/auth.middleware.js';
import { setToken, setFeature, health } from '../controllers/superadmin.aggregator.controller.js';

const router = express.Router();
router.use(requireSuperadmin);
router.post('/restaurants/:rid/aggregator/token', setToken);
router.post('/restaurants/:rid/aggregator/feature', setFeature);
router.get('/aggregator/health', health);
export default router;
