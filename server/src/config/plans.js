/**
 * Plan features and prices. Single source of truth for gating.
 * PRD v6.1: Starter (up to 15 tables, no mood/analytics/digest/delivery/waitlist/group/push/invoice/csv);
 * Growth+ = mood, analytics, digest, delivery, waitlist, groupOrder, push, invoice, csvImport, unlimited tables.
 */

export const PLAN_FEATURES = {
  starter: {
    tableLimit: 15,
    mood: false,
    analytics: false,
    digest: false,
    delivery: false,
    waitlist: false,
    groupOrder: false,
    push: false,
    invoice: false,
    csvImport: false,
    onlinePayments: false,
    roomService: false,
  },
  growth: {
    tableLimit: null,
    mood: true,
    analytics: true,
    digest: true,
    delivery: true,
    waitlist: true,
    groupOrder: true,
    push: true,
    invoice: true,
    csvImport: true,
    onlinePayments: true,
    roomService: true,
  },
  pro: {
    tableLimit: null,
    mood: true,
    analytics: true,
    digest: true,
    delivery: true,
    waitlist: true,
    groupOrder: true,
    push: true,
    invoice: true,
    csvImport: true,
    onlinePayments: true,
    roomService: true,
  },
  enterprise: {
    tableLimit: null,
    mood: true,
    analytics: true,
    digest: true,
    delivery: true,
    waitlist: true,
    groupOrder: true,
    push: true,
    invoice: true,
    csvImport: true,
    onlinePayments: true,
    roomService: true,
  },
};

/** India prices: monthly (INR). Yearly = 10 × monthly (2 months free). */
export const PLAN_PRICES_INR = {
  starter: { monthly: 999, yearly: 9990 },
  growth: { monthly: 2499, yearly: 24990 },
  pro: { monthly: 6999, yearly: 69990 },
  enterprise: { monthly: null, yearly: null },
};

/** Starter: kitchen + manager + cashier. Growth+: kitchen, manager, supervisor, cashier, captain. */
export function getAllowedStaffRoles(restaurant) {
  const tier = (restaurant?.plan?.tier || 'starter').toLowerCase();
  if (tier === 'starter') return ['kitchen', 'manager', 'cashier'];
  return ['kitchen', 'manager', 'supervisor', 'cashier', 'captain'];
}

export function getPlanFeatures(restaurant) {
  const tier = (restaurant?.plan?.tier || 'starter').toLowerCase();
  const base = { ...(PLAN_FEATURES[tier] || PLAN_FEATURES.starter) };
  const overrides = restaurant?.plan?.featureOverrides;
  if (overrides && typeof overrides === 'object') {
    const baseKeys = Object.keys(PLAN_FEATURES.starter);
    for (const key of Object.keys(overrides)) {
      if (baseKeys.includes(key) && typeof overrides[key] === 'boolean') {
        base[key] = overrides[key];
      }
    }
  }
  return base;
}

export function hasPlanFeature(restaurant, feature) {
  const features = getPlanFeatures(restaurant);
  return features[feature] === true;
}

/** True if plan is active and (no period end set, or period end is in the future). */
export function isSubscriptionActive(restaurant) {
  if (!restaurant?.plan?.isActive) return false;
  const endsAt = restaurant.plan.currentPeriodEndsAt;
  if (!endsAt) return true;
  return new Date(endsAt) > new Date();
}

/** During active trial, use trialTableLimit (default 2); otherwise plan's tableLimit. tableLimitOverride wins when set. */
export function getTableLimit(restaurant) {
  const override = restaurant?.plan?.tableLimitOverride;
  if (override != null && Number(override) > 0) return Number(override);
  const trialEndsAt = restaurant?.plan?.trialEndsAt;
  if (trialEndsAt && new Date(trialEndsAt) > new Date()) {
    return restaurant.plan.trialTableLimit ?? 2;
  }
  return getPlanFeatures(restaurant).tableLimit;
}
