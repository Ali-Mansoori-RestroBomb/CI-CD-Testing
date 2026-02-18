import express from 'express';
import { requireOwnerOrManager } from '../middleware/auth.middleware.js';
import * as bannerController from '../controllers/banner.controller.js';

const router = express.Router();

router.get('/:restaurantId/banners', requireOwnerOrManager, bannerController.getBanners);
router.patch('/:restaurantId/banners', requireOwnerOrManager, bannerController.updateBanners);

export default router;
