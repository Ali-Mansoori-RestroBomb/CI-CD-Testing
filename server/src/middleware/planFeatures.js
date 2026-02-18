import Restaurant from '../models/Restaurant.js';
import { getPlanFeatures, hasPlanFeature, isSubscriptionActive } from '../config/plans.js';

export function getPlanFeaturesForRestaurant(restaurant) {
  return getPlanFeatures(restaurant);
}

/**
 * Middleware: block owner dashboard access when subscription has expired (currentPeriodEndsAt in the past).
 * Use after authenticate + owner/manager role. Do not attach to GET /restaurants/me so client can load restaurant and show expired UI.
 */
export async function requireActivePlan(req, res, next) {
  try {
    const restaurantId = req.user?.restaurantId || req.params?.restaurantId;
    if (!restaurantId) return res.status(403).json({ error: 'Forbidden' });
    const restaurant = await Restaurant.findById(restaurantId).select('plan').lean();
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });
    const periodEnd = restaurant?.plan?.currentPeriodEndsAt;
    if (periodEnd && new Date(periodEnd) <= new Date() && !isSubscriptionActive(restaurant)) {
      return res.status(403).json({ error: 'Plan expired', code: 'PLAN_EXPIRED' });
    }
    next();
  } catch (err) {
    next(err);
  }
}

/**
 * Middleware: require that the restaurant (from req.user.restaurantId) has the given plan feature.
 * Use after requireOwner. Sets req.planFeatures for downstream use.
 */
export function requirePlanFeature(feature) {
  return async function (req, res, next) {
    try {
      const restaurantId = req.user?.restaurantId || req.params?.restaurantId;
      if (!restaurantId) {
        return res.status(403).json({ error: 'Forbidden' });
      }
      const restaurant = await Restaurant.findById(restaurantId).select('plan').lean();
      if (!restaurant) {
        return res.status(404).json({ error: 'Restaurant not found' });
      }
      const features = getPlanFeatures(restaurant);
      req.planFeatures = features;
      if (!hasPlanFeature(restaurant, feature)) {
        return res.status(403).json({
          error: 'Upgrade to Growth plan to use this feature',
        });
      }
      next();
    } catch (err) {
      next(err);
    }
  };
}
