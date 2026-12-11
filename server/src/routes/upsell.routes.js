import express from 'express';
import { validateObjectId } from '../middleware/validateObjectId.js';
import { getUpsellPairings, getUpsellCheckout, trackUpsell, getComboProgress } from '../controllers/public.controller.js';

const router = express.Router();
router.use(validateObjectId('restaurantId'));

router.get('/restaurants/:restaurantId/upsell/pairings', getUpsellPairings);
router.get('/restaurants/:restaurantId/upsell/checkout', getUpsellCheckout);
router.post('/restaurants/:restaurantId/upsell/track', trackUpsell);
router.get('/restaurants/:restaurantId/combo-progress', getComboProgress);

export default router;
