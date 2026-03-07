/**
 * Mirror of server plan features for UI gating. Keep in sync with server/src/config/plans.js
 * Segment-based: Cafe / Restaurant bundles + custom tier.
 */

const ALL_FALSE = {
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
  cafeMode: false,
  upsell: false,
  sizeNudge: false,
  repeatCustomer: false,
  waveKds: false,
  customerCourseTracking: false,
  kitchenNarrator: false,
  adaptiveEta: false,
  captainApp: false,
  whatsappKitchenAlerts: false,
  inventory: false,
  shiftReports: false,
  splitBill: false,
  profitabilityAnalytics: false,
  menuMatrix: false,
  purchaseSuggestions: false,
};

export const PLAN_FEATURES = {
  starter: {
    ...ALL_FALSE,
    tableLimit: 15,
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
    cafeMode: true,
    upsell: true,
    sizeNudge: true,
    repeatCustomer: true,
    waveKds: true,
    customerCourseTracking: true,
    kitchenNarrator: false,
    adaptiveEta: true,
    captainApp: false,
    whatsappKitchenAlerts: false,
    inventory: true,
    shiftReports: true,
    splitBill: true,
    profitabilityAnalytics: false,
    menuMatrix: false,
    purchaseSuggestions: false,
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
    cafeMode: true,
    upsell: true,
    sizeNudge: true,
    repeatCustomer: true,
    waveKds: true,
    customerCourseTracking: true,
    kitchenNarrator: true,
    adaptiveEta: true,
    captainApp: true,
    whatsappKitchenAlerts: true,
    inventory: true,
    shiftReports: true,
    splitBill: true,
    profitabilityAnalytics: true,
    menuMatrix: true,
    purchaseSuggestions: true,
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
    cafeMode: true,
    upsell: true,
    sizeNudge: true,
    repeatCustomer: true,
    waveKds: true,
    customerCourseTracking: true,
    kitchenNarrator: true,
    adaptiveEta: true,
    captainApp: true,
    whatsappKitchenAlerts: true,
    inventory: true,
    shiftReports: true,
    splitBill: true,
    profitabilityAnalytics: true,
    menuMatrix: true,
    purchaseSuggestions: true,
  },
  custom: {
    ...ALL_FALSE,
    tableLimit: 15,
  },
};

export const PLAN_PRICES_INR = {
  starter: { monthly: 999, yearly: 9990 },
  growth: { monthly: 2499, yearly: 24990 },
  pro: { monthly: 6999, yearly: 69990 },
  enterprise: { monthly: null, yearly: null },
};

/** Segment plan templates for superadmin picker. Keys and featureOverrides must match server. */
export const SEGMENT_PLAN_TEMPLATES = {
  cafe_starter: {
    tier: 'custom',
    label: 'Cafe Starter',
    monthlyPrice: 699,
    yearlyPrice: 6990,
    featureOverrides: {
      tableLimit: 10,
      push: true,
      cafeMode: true,
      sizeNudge: true,
      shiftReports: true,
    },
  },
  cafe_growth: {
    tier: 'custom',
    label: 'Cafe Growth',
    monthlyPrice: 1499,
    yearlyPrice: 14990,
    featureOverrides: {
      tableLimit: null,
      push: true,
      cafeMode: true,
      sizeNudge: true,
      upsell: true,
      repeatCustomer: true,
      analytics: true,
      onlinePayments: true,
      csvImport: true,
      inventory: true,
      shiftReports: true,
      splitBill: true,
    },
  },
  restaurant_starter: {
    tier: 'starter',
    label: 'Restaurant Starter',
    monthlyPrice: 999,
    yearlyPrice: 9990,
    featureOverrides: {},
  },
  restaurant_growth: {
    tier: 'growth',
    label: 'Restaurant Growth',
    monthlyPrice: 2499,
    yearlyPrice: 24990,
    featureOverrides: {},
  },
  restaurant_pro: {
    tier: 'pro',
    label: 'Restaurant Pro',
    monthlyPrice: 4999,
    yearlyPrice: 49990,
    featureOverrides: {},
  },
};

export function getPlanDisplayName(tier) {
  const names = { starter: 'Starter', growth: 'Growth', pro: 'Pro', enterprise: 'Enterprise', custom: 'Custom' };
  return names[tier?.toLowerCase()] || tier || 'Starter';
}

function capitalize(s) {
  if (!s || typeof s !== 'string') return s;
  return s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();
}

/** Segment-aware plan name for dashboard: "Cafe Growth", "Custom Plan", or "Growth Plan". */
export function getSegmentPlanName(restaurant) {
  const { segment, plan } = restaurant || {};
  if (plan?.customLabel) return plan.customLabel;
  if (segment === 'cafe') return `Cafe ${capitalize(plan?.tier || 'starter')}`;
  return `${capitalize(plan?.tier || 'starter')} Plan`;
}

export function getPlanFeatures(restaurant) {
  const tier = (restaurant?.plan?.tier || 'starter').toLowerCase();
  const base = { ...(PLAN_FEATURES[tier] || PLAN_FEATURES.starter) };
  const overrides = restaurant?.plan?.featureOverrides;
  if (overrides && typeof overrides === 'object') {
    const baseKeys = Object.keys(PLAN_FEATURES.starter);
    for (const key of Object.keys(overrides)) {
      if (!baseKeys.includes(key)) continue;
      if (key === 'tableLimit' && (typeof overrides[key] === 'number' || overrides[key] === null)) {
        base[key] = overrides[key];
      } else if (typeof overrides[key] === 'boolean') {
        base[key] = overrides[key];
      }
    }
  }
  return base;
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

/** All feature keys for UI (grouped). */
export const FEATURE_KEYS_ORDERING = [
  'delivery', 'onlinePayments', 'roomService', 'groupOrder', 'waitlist', 'invoice',
];
export const FEATURE_KEYS_CAFE = ['cafeMode', 'sizeNudge', 'upsell', 'repeatCustomer'];
export const FEATURE_KEYS_RESTAURANT = ['waveKds', 'customerCourseTracking', 'adaptiveEta'];
export const FEATURE_KEYS_AI = ['kitchenNarrator', 'captainApp', 'whatsappKitchenAlerts'];
export const FEATURE_KEYS_ANALYTICS = ['analytics', 'csvImport', 'digest', 'push', 'mood'];
export const FEATURE_KEYS_POS_INVENTORY = ['inventory', 'shiftReports', 'splitBill', 'profitabilityAnalytics', 'menuMatrix', 'purchaseSuggestions'];

export const FEATURE_LABELS = {
  mood: 'Mood engine',
  analytics: 'Analytics dashboard',
  digest: 'AI weekly digest',
  delivery: 'Delivery orders',
  waitlist: 'Waitlist',
  groupOrder: 'Group ordering',
  push: 'Push notifications',
  invoice: 'Invoice PDF / GST',
  csvImport: 'CSV import',
  onlinePayments: 'Online payments',
  roomService: 'Room service',
  cafeMode: 'Cafe Mode (counter, Make Next KDS, queue)',
  upsell: 'Upsell engine (cart + checkout)',
  sizeNudge: 'Size nudge (inline variant buttons)',
  repeatCustomer: 'Repeat customer "Your Usual?"',
  waveKds: 'Wave KDS (Rail Mode, stations)',
  customerCourseTracking: 'Customer course tracking (PWA progress bar)',
  kitchenNarrator: 'Kitchen Narrator (Claude on KDS)',
  adaptiveEta: 'Adaptive ETA learning',
  captainApp: 'Captain App',
  whatsappKitchenAlerts: 'WhatsApp kitchen alerts',
  inventory: 'Inventory management (ingredients, suppliers, recipes, POs, waste)',
  shiftReports: 'Shift close / Z-Report',
  splitBill: 'Split bill',
  profitabilityAnalytics: 'Per-dish profitability analytics',
  menuMatrix: 'Menu engineering matrix (Star/Plow Horse/Puzzle/Dog)',
  purchaseSuggestions: 'Smart purchase suggestions (AI-based reorder)',
};

/** Base monthly price (INR) for custom plan builder. */
export const BASE_PRICE_CUSTOM = 499;

/** Per-feature add-on monthly price (INR) for itemized price chart. Use 0 for "included in base". */
export const FEATURE_PRICES_INR = {
  mood: 100,
  analytics: 200,
  digest: 100,
  delivery: 150,
  waitlist: 100,
  groupOrder: 50,
  push: 50,
  invoice: 50,
  csvImport: 50,
  onlinePayments: 150,
  roomService: 100,
  cafeMode: 150,
  upsell: 150,
  sizeNudge: 0,
  repeatCustomer: 100,
  waveKds: 200,
  customerCourseTracking: 50,
  kitchenNarrator: 150,
  adaptiveEta: 50,
  captainApp: 100,
  whatsappKitchenAlerts: 50,
  inventory: 200,
  shiftReports: 100,
  splitBill: 50,
  profitabilityAnalytics: 200,
  menuMatrix: 150,
  purchaseSuggestions: 150,
};

const YEARLY_MULTIPLIER = 10;

/**
 * Itemized price for superadmin plan builder.
 * @param {Record<string, boolean>} featureChecks - which features are enabled
 * @param {string} [templateKey] - e.g. 'cafe_starter', 'custom', or ''
 * @returns {{ base: number, lines: Array<{ key: string, label: string, price: number }>, totalMonthly: number, totalYearly: number, templateLabel?: string }}
 */
export function getItemizedPrice(featureChecks, templateKey) {
  const hasTemplate = templateKey && templateKey !== 'custom' && SEGMENT_PLAN_TEMPLATES[templateKey];
  const template = hasTemplate ? SEGMENT_PLAN_TEMPLATES[templateKey] : null;

  if (template && template.monthlyPrice != null) {
    const tierFeatures = PLAN_FEATURES[template.tier] || PLAN_FEATURES.starter;
    const overrides = template.featureOverrides || {};
    const enabledKeys = Object.keys(FEATURE_PRICES_INR).filter(
      (key) => overrides[key] === true || (overrides[key] !== false && tierFeatures[key] === true)
    );
    const lines = enabledKeys.map((key) => ({
      key,
      label: FEATURE_LABELS[key] || key,
      price: FEATURE_PRICES_INR[key] ?? 0,
    }));
    return {
      base: 0,
      lines,
      totalMonthly: template.monthlyPrice,
      totalYearly: template.yearlyPrice ?? template.monthlyPrice * YEARLY_MULTIPLIER,
      templateLabel: template.label,
    };
  }

  const base = BASE_PRICE_CUSTOM;
  const lines = [];
  let sum = 0;
  for (const key of Object.keys(FEATURE_PRICES_INR)) {
    if (featureChecks[key] === true) {
      const price = FEATURE_PRICES_INR[key] ?? 0;
      lines.push({ key, label: FEATURE_LABELS[key] || key, price });
      sum += price;
    }
  }
  const totalMonthly = base + sum;
  const totalYearly = totalMonthly * YEARLY_MULTIPLIER;
  return { base, lines, totalMonthly, totalYearly };
}
