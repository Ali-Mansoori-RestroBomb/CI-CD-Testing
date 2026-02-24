/**
 * Mirror of server plan features for UI gating. Keep in sync with server/src/config/plans.js
 * PRD v6.1: Starter 15 tables; Growth+ has waitlist, groupOrder, push, invoice, csvImport.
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

export const PLAN_PRICES_INR = {
  starter: { monthly: 999, yearly: 9990 },
  growth: { monthly: 2499, yearly: 24990 },
  pro: { monthly: 6999, yearly: 69990 },
  enterprise: { monthly: null, yearly: null },
};

export function getPlanDisplayName(tier) {
  const names = { starter: 'Starter', growth: 'Growth', pro: 'Pro Chain', enterprise: 'Enterprise' };
  return names[tier?.toLowerCase()] || tier || 'Starter';
}

export function getPlanFeatures(restaurant) {
  const tier = (restaurant?.plan?.tier || 'starter').toLowerCase();
  return PLAN_FEATURES[tier] || PLAN_FEATURES.starter;
}

export function hasPlanFeature(restaurant, feature) {
  return getPlanFeatures(restaurant)[feature] === true;
}

/** True if plan is active and (no period end set, or period end is in the future). */
export function isSubscriptionActive(restaurant) {
  if (!restaurant?.plan?.isActive) return false;
  const endsAt = restaurant.plan.currentPeriodEndsAt;
  if (!endsAt) return true;
  return new Date(endsAt) > new Date();
}

/** During active trial, use trialTableLimit (default 2); otherwise plan's tableLimit. */
export function getTableLimit(restaurant) {
  const trialEndsAt = restaurant?.plan?.trialEndsAt;
  if (trialEndsAt && new Date(trialEndsAt) > new Date()) {
    return restaurant.plan.trialTableLimit ?? 2;
  }
  return getPlanFeatures(restaurant).tableLimit;
}
