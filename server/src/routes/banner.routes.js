import express from 'express';
import { requireOwnerOrManager } from '../middleware/auth.middleware.js';
import { validateObjectId } from '../middleware/validateObjectId.js';
import * as bannerController from '../controllers/banner.controller.js';

const router = express.Router();
router.use(validateObjectId('restaurantId'));

router.get('/:restaurantId/banners', requireOwnerOrManager, bannerController.getBanners);
router.patch('/:restaurantId/banners', requireOwnerOrManager, bannerController.updateBanners);

export default router;
