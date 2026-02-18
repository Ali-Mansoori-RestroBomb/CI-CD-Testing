import express from 'express';
import { requireOwner, requireRestaurant } from '../middleware/auth.middleware.js';
import { requireActivePlan } from '../middleware/planFeatures.js';
import * as restaurantController from '../controllers/restaurant.controller.js';

const router = express.Router();

router.get('/me', requireRestaurant, restaurantController.getMe);
router.patch('/me', requireOwner, requireActivePlan, restaurantController.patchMe);
router.post('/me/settings/test-print', requireOwner, requireActivePlan, restaurantController.testPrint);

export default router;
