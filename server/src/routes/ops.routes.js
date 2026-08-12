import express from 'express';
import Restaurant from '../models/Restaurant.js';
import { authenticate } from '../middleware/auth.middleware.js';
import { validateObjectId } from '../middleware/validateObjectId.js';
// Named `processCtrl`, not `process` — the brief's `import * as process`
// shadows Node's global `process` object for the whole module scope. Harmless
// today (nothing here reads `process.env`), but a footgun for whoever edits
// this file next.
import * as processCtrl from '../controllers/opsProcess.controller.js';

const router = express.Router();

/**
 * Per-store opt-in. 404 rather than 403: a store without the flag should look
 * like the feature does not exist, not like it exists and is refused.
 */
export async function requireOpsFlag(req, res, next) {
  try {
    const r = await Restaurant.findById(req.params.restaurantId).select('flags.ops').lean();
    if (!r?.flags?.ops) return res.status(404).json({ error: 'Not found' });
    next();
  } catch (err) { next(err); }
}

/**
 * DEVIATION from the brief: the brief mounted this pathlessly —
 * `router.use(validateObjectId('restaurantId', 'pid'))` — which is a
 * documented no-op. A pathless `router.use` middleware runs before Express
 * has matched any route pattern below it, so `req.params` is still `{}` at
 * that point regardless of what the eventual URL contains; the check inside
 * silently short-circuits on every request. A guard that provably cannot
 * fire is worse than no guard — the next reader believes ids are validated
 * here when they never were.
 *
 * Attached per-route instead, so it runs after Express has matched
 * `:restaurantId`/`:pid` and genuinely validates them — before
 * `requireOpsFlag`'s own `findById` (which would otherwise CastError on a
 * malformed id) and before the controller. Nothing about tenancy depends on
 * this either way: every controller query already scopes by `restaurantId`
 * in its filter (see opsProcess.controller.js), and that layer also guards
 * against a malformed id independently, since it is unit-tested by calling
 * the controllers directly, bypassing this router entirely.
 */
const withRestaurantId = validateObjectId('restaurantId');
const withProcessIds = validateObjectId('restaurantId', 'pid');

router.get('/:restaurantId/ops/processes', authenticate, withRestaurantId, requireOpsFlag, processCtrl.listProcesses);
router.post('/:restaurantId/ops/processes', authenticate, withRestaurantId, requireOpsFlag, processCtrl.createProcess);
router.patch('/:restaurantId/ops/processes/:pid', authenticate, withProcessIds, requireOpsFlag, processCtrl.updateProcess);
router.delete('/:restaurantId/ops/processes/:pid', authenticate, withProcessIds, requireOpsFlag, processCtrl.deleteProcess);

export default router;
