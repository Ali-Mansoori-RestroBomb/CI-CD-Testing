import express from 'express';
import { requireBillsAccess, requireRestaurantOwner } from '../middleware/auth.middleware.js';
import { requireOutletMatch } from './ops.routes.js';
import { validateObjectId } from '../middleware/validateObjectId.js';
import Restaurant from '../models/Restaurant.js';
import * as bills from '../controllers/bills.controller.js';

const router = express.Router();

/**
 * Per-outlet switch for Utility Bills. Not plan-gated.
 *
 * 404, not 403, and it must run AFTER `requireOutletMatch`: a caller pointed
 * at another outlet is refused by the outlet check first, or the 404-vs-403
 * split would tell a cross-tenant caller whether that store has the feature.
 * Same shape and reasoning as `requireHrFlag` / `requireOpsFlag`.
 */
export async function requireBillsFlag(req, res, next) {
  try {
    const r = await Restaurant.findById(req.params.restaurantId).select('flags.utilityBills').lean();
    if (!r?.flags?.utilityBills) return res.status(404).json({ error: 'Not found' });
    next();
  } catch (err) { next(err); }
}

/**
 * Every path begins `/:restaurantId/bills/` so `moduleForPath` resolves it to
 * the single-segment `bills` module. `requireOutletMatch` is composed here so
 * a route added later cannot forget it.
 */
const gate = (...role) => [...role, requireOutletMatch, requireBillsFlag];
// Guards are spelled out on each route (not aliased) so deriveRoleMatrix can
// read them from this file.
const id = validateObjectId('id');

router.get('/:restaurantId/bills', ...gate(...requireBillsAccess), bills.listBills);
router.get('/:restaurantId/bills/attention', ...gate(...requireBillsAccess), bills.attention);

router.post('/:restaurantId/bills/templates', ...gate(...requireRestaurantOwner), bills.createTemplate);
router.patch('/:restaurantId/bills/templates/:id', ...gate(...requireRestaurantOwner), id, bills.updateTemplate);
router.post('/:restaurantId/bills/templates/:id/archive', ...gate(...requireRestaurantOwner), id, bills.archiveTemplate);

router.patch('/:restaurantId/bills/occurrences/:id', ...gate(...requireBillsAccess), id, bills.patchOccurrence);
// Outlet pay: via 'outlet', canManage false — the usual expense approval rule.
router.post('/:restaurantId/bills/occurrences/:id/pay', ...gate(...requireBillsAccess), id, bills.payOccurrence);
router.post('/:restaurantId/bills/occurrences/:id/unpay', ...gate(...requireRestaurantOwner), id, bills.unpayOccurrence);
router.post('/:restaurantId/bills/occurrences/:id/skip', ...gate(...requireRestaurantOwner), id, bills.skipOne);

export default router;
