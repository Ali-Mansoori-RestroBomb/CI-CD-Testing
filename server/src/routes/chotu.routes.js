import express from 'express';
import { requireOwnerOrManager } from '../middleware/auth.middleware.js';
import { requireOutletMatch } from './ops.routes.js';
import Restaurant from '../models/Restaurant.js';
import { chotuTier } from '../services/chotu/tier.js';
import { validateObjectId } from '../middleware/validateObjectId.js';
import * as ctrl from '../controllers/chotu.controller.js';

const router = express.Router();

/**
 * Per-outlet switch (`flags.chotuNotes`). 404, not 403, and it must run AFTER
 * `requireOutletMatch`: a cross-tenant caller is refused there first, so the
 * 404-vs-403 split cannot be used to learn whether another store has Chotu.
 * Same reasoning as `requireHrFlag`.
 *
 * Loads the restaurant once and hands it (and the resolved tier) to the
 * controller so no handler re-reads it.
 */
export async function requireChotu(req, res, next) {
  try {
    const r = await Restaurant.findById(req.params.restaurantId).select('flags plan settings.timezone settings.businessDayStart settings.smartFeatures').lean();
    if (!r?.flags?.chotuNotes) return res.status(404).json({ error: 'Not found' });
    req.chotuRestaurant = r;
    req.chotuTier = chotuTier(r);
    next();
  } catch (err) { next(err); }
}

/** Every /chotu/* route uses this; paths begin `/:restaurantId/chotu/`. */
export const chotuGate = [...requireOwnerOrManager, requireOutletMatch, requireChotu];

router.get('/:restaurantId/chotu/tier', ...chotuGate, ctrl.getTier);
router.get('/:restaurantId/chotu/today', ...chotuGate, ctrl.getToday);
router.get('/:restaurantId/chotu/notes', ...chotuGate, ctrl.listNotes);
router.post('/:restaurantId/chotu/notes/:id/read', ...chotuGate, validateObjectId('id'), ctrl.markRead);
router.post('/:restaurantId/chotu/notes/:id/snooze', ...chotuGate, validateObjectId('id'), ctrl.snooze);
router.post('/:restaurantId/chotu/notes/:id/done', ...chotuGate, validateObjectId('id'), ctrl.markDone);
router.get('/:restaurantId/chotu/prefs', ...chotuGate, ctrl.getPrefs);
router.patch('/:restaurantId/chotu/prefs', ...chotuGate, ctrl.patchPrefs);

export default router;
