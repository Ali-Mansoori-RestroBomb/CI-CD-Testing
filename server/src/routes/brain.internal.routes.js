import express from 'express';
import { validateObjectId } from '../middleware/validateObjectId.js';
import * as brainInternal from '../controllers/brain.internal.controller.js';

const router = express.Router();

router.use(brainInternal.requireBrainInternal);
console.log(1);

router.patch(
  '/restaurants/:restaurantId/menu-items/:itemId/availability',
  validateObjectId('restaurantId', 'itemId'),
  brainInternal.patchMenuItemAvailability
);
router.patch(
  '/restaurants/:restaurantId/menu-items/:itemId/price',
  validateObjectId('restaurantId', 'itemId'),
  brainInternal.patchMenuItemPrice
);
router.post(
  '/restaurants/:restaurantId/announcements',
  validateObjectId('restaurantId'),
  brainInternal.createAnnouncement
);
router.post(
  '/restaurants/:restaurantId/offers/auto-create',
  validateObjectId('restaurantId'),
  brainInternal.createAutoOffer
);
router.post(
  '/restaurants/:restaurantId/offers/create',
  validateObjectId('restaurantId'),
  brainInternal.createChatOffer
);
router.post(
  '/restaurants/:restaurantId/ingredients/:ingredientId/add-stock',
  validateObjectId('restaurantId', 'ingredientId'),
  brainInternal.addIngredientStock
);
router.post(
  '/restaurants/:restaurantId/ingredients/:ingredientId/waste',
  validateObjectId('restaurantId', 'ingredientId'),
  brainInternal.logIngredientWaste
);
router.post(
  '/restaurants/:restaurantId/ingredients/create',
  validateObjectId('restaurantId'),
  brainInternal.createIngredient
);
router.get(
  '/restaurants/:restaurantId/dish-costs',
  validateObjectId('restaurantId'),
  brainInternal.getDishCosts
);
// #265: the dashboard's own sales figure for "aaj ka sale kitna hua?".
router.get(
  '/restaurants/:restaurantId/sales-summary',
  validateObjectId('restaurantId'),
  brainInternal.getSalesSummary
);

export default router;
