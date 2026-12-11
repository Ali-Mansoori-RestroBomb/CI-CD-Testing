import { isInventoryV2 } from '../services/v2/inventoryFlag.js';

/**
 * Refuse anything on the v2 inventory router for an outlet still on legacy.
 *
 * 403 rather than 404: the route exists, the outlet is simply not cut over, and
 * an operator who has somehow reached a v2 screen deserves to be told which of
 * the two systems they are looking at. Mount AFTER requireActivePlan and
 * requirePlanFeature('inventory') so a plan problem is reported as a plan
 * problem.
 *
 * The tenant check below runs BEFORE the flag lookup, not after: restaurant
 * ids are not secret (they appear in every table QR and menu URL), so if the
 * flag were checked first, an authenticated user of restaurant A could name
 * restaurant B and read B's inventoryV2 status off which 403 message came
 * back — a 403 here vs. falling through to the controller's own
 * assertRestaurantMatch 403. Same ordering rule this branch already applies
 * to the legacy refusal guards in inventory.controller.js.
 */
export async function requireInventoryV2(req, res, next) {
  try {
    const restaurantId = req.params.restaurantId;
    if (!restaurantId || req.user?.restaurantId?.toString() !== restaurantId) {
      return res.status(403).json({ error: 'Forbidden' });
    }
    if (await isInventoryV2(restaurantId)) return next();
    return res.status(403).json({ error: 'This outlet is not on the new inventory yet' });
  } catch (err) {
    return next(err);
  }
}

export default requireInventoryV2;
