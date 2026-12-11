import Restaurant from '../models/Restaurant.js';
import { getRestaurantPlan } from '../services/authCache.js';
import Order from '../models/Order.js';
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
    // PERF-005: the plan doc is cached 30 s (invalidated on plan writes); the
    // expiry comparison below still uses the current time.
    const restaurant = await getRestaurantPlan(restaurantId);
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
      const restaurant = await getRestaurantPlan(restaurantId);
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

/**
 * Middleware: enforce monthly order limit for cloud kitchens (orderLimit in plan).
 * Skips when orderLimit is null (unlimited). Use before order creation.
 */
export function requireOrderQuota() {
  return async function (req, res, next) {
    try {
      const restaurantId = req.user?.restaurantId || req.params?.restaurantId || req.body?.restaurantId;
      if (!restaurantId) return next();
      const restaurant = await Restaurant.findById(restaurantId).select('plan segment').lean();
      if (!restaurant) return next();
      const features = getPlanFeatures(restaurant);
      const orderLimit = features.orderLimit ?? restaurant.plan?.orderLimit;
      if (orderLimit == null) return next();
      const periodEnd = restaurant.plan?.currentPeriodEndsAt;
      const periodStart = periodEnd
        ? new Date(new Date(periodEnd).getTime() - 30 * 24 * 60 * 60 * 1000)
        : new Date(new Date().getFullYear(), new Date().getMonth(), 1);
      const count = await Order.countDocuments({
        restaurantId,
        createdAt: { $gte: periodStart },
        status: { $nin: ['cancelled'] },
      });
      if (count >= orderLimit) {
        return res.status(403).json({
          error: 'Monthly order limit reached. Upgrade your plan.',
          code: 'ORDER_LIMIT_REACHED',
        });
      }
      next();
    } catch (err) {
      next(err);
    }
  };
}
