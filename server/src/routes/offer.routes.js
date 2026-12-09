import express from 'express';
import { requireOwnerOrManager, requireOrdersTableMap } from '../middleware/auth.middleware.js';
import { requireActivePlan } from '../middleware/planFeatures.js';
import { validateObjectId } from '../middleware/validateObjectId.js';
import * as offerController from '../controllers/offer.controller.js';

const router = express.Router();
router.use(validateObjectId('restaurantId', 'offerId'));

// Read is order-taking-scoped so supervisors can apply offers/combos at Fast POS.
// Mutations stay owner/manager.
router.get('/:restaurantId/offers', requireOrdersTableMap, requireActivePlan, offerController.listOffers);
router.post('/:restaurantId/offers', requireOwnerOrManager, requireActivePlan, offerController.createOffer);
router.patch('/:restaurantId/offers/:offerId', requireOwnerOrManager, requireActivePlan, offerController.updateOffer);
router.delete('/:restaurantId/offers/:offerId', requireOwnerOrManager, requireActivePlan, offerController.deleteOffer);

export default router;
