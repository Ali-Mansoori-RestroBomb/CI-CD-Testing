import { isInventoryV2 } from '../services/v2/inventoryFlag.js';

/**
 * Refuse anything on the v2 inventory router for an outlet still on legacy.
 *
 * 403 rather than 404: the route exists, the outlet is simply not cut over, and
 * an operator who has somehow reached a v2 screen deserves to be told which of
 * the two systems they are looking at. Mount AFTER requireActivePlan and
 * requirePlanFeature('inventory') so a plan problem is reported as a plan
 * problem.
 */
export async function requireInventoryV2(req, res, next) {
  try {
    if (await isInventoryV2(req.params.restaurantId)) return next();
    return res.status(403).json({ error: 'This outlet is not on the new inventory yet' });
  } catch (err) {
    return next(err);
  }
}

export default requireInventoryV2;
