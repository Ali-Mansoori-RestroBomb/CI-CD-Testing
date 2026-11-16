/**
 * Plan features and prices. Single source of truth for gating.
 * PRD v6.1: Starter (up to 15 tables); Growth+ = mood, analytics, digest, delivery, waitlist, groupOrder, push, invoice, csvImport.
 * Segment-based: Cafe / Restaurant bundles + custom tier with featureOverrides.
 */

const ALL_FALSE = {
  tableLimit: 15,
  orderLimit: null,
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
  hr: false,
  shiftReports: false,
  splitBill: false,
  profitabilityAnalytics: false,
  menuMatrix: false,
  purchaseSuggestions: false,
  counterFlow: false,
  kioskMode: false,
  decisionTree: false,
  tokenBoard: false,
  fixedCombos: false,
  qsrKds: false,
  fastPos: false,
  posVoice: false,
  buildYourCombo: false,
  comboSuggester: false,
  menuInsights: false,
  peakHourAlerts: false,
  dynamicPricingHints: false,
  decisionTreeOptimizer: false,
  reorderIntelligence: false,
  comboAnalytics: false,
  frequentItems: false,
  brainAsk: false,
  chotuFull: false,
  deadHourOffers: false,
  aggregatorSync: false,
  brainExpectedStock: false,
  brainSuggestedPar: false,
  pnl: false,
  loyaltyProgram: false,
  whatsapp: false,
  offlineMode: false,
  marketingKit: false,
};

export const PLAN_FEATURES = {
  starter: {
    ...ALL_FALSE,
    tableLimit: 15,
    orderLimit: null,
    push: true,
    splitBill: true,
    marketingKit: true,
  },
  growth: {
    tableLimit: null,
    orderLimit: null,
    marketingKit: true,
    mood: true,
    analytics: true,
    digest: true,
    whatsapp: true,
    offlineMode: true,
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
    loyaltyProgram: true,
    waveKds: true,
    customerCourseTracking: true,
    kitchenNarrator: false,
    adaptiveEta: true,
    captainApp: false,
    whatsappKitchenAlerts: false,
    inventory: true,
    hr: true,
    shiftReports: true,
    splitBill: true,
    profitabilityAnalytics: false,
    menuMatrix: false,
    purchaseSuggestions: false,
    brainAsk: true,
    chotuFull: true,
    deadHourOffers: true,
    brainExpectedStock: true,
    brainSuggestedPar: true,
    pnl: true,
  },
  pro: {
    tableLimit: null,
    orderLimit: null,
    marketingKit: true,
    mood: true,
    analytics: true,
    digest: true,
    whatsapp: true,
    offlineMode: true,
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
    loyaltyProgram: true,
    waveKds: true,
    customerCourseTracking: true,
    kitchenNarrator: true,
    adaptiveEta: true,
    captainApp: true,
    whatsappKitchenAlerts: true,
    inventory: true,
    hr: true,
    shiftReports: true,
    splitBill: true,
    profitabilityAnalytics: true,
    menuMatrix: true,
    purchaseSuggestions: true,
    brainAsk: true,
    chotuFull: true,
    deadHourOffers: true,
    brainExpectedStock: true,
    brainSuggestedPar: true,
    pnl: true,
  },
  enterprise: {
    tableLimit: null,
    orderLimit: null,
    marketingKit: true,
    mood: true,
    analytics: true,
    digest: true,
    whatsapp: true,
    offlineMode: true,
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
    loyaltyProgram: true,
    waveKds: true,
    customerCourseTracking: true,
    kitchenNarrator: true,
    adaptiveEta: true,
    captainApp: true,
    whatsappKitchenAlerts: true,
    inventory: true,
    hr: true,
    shiftReports: true,
    splitBill: true,
    profitabilityAnalytics: true,
    menuMatrix: true,
    purchaseSuggestions: true,
    brainAsk: true,
    chotuFull: true,
    deadHourOffers: true,
    brainExpectedStock: true,
    brainSuggestedPar: true,
    pnl: true,
  },
  custom: {
    ...ALL_FALSE,
    tableLimit: 15,
    orderLimit: null,
  },
  marketing: {
    ...ALL_FALSE,
    tableLimit: 0,
    orderLimit: null,
    marketingKit: true,
  },
};

const CLOUD_STARTER_OVERRIDES = {
  tableLimit: 0,
  orderLimit: null,
  delivery: true,
  onlinePayments: true,
  push: true,
  shiftReports: true,
  splitBill: true,
  invoice: true,
  mood: false,
  analytics: false,
  digest: false,
  waitlist: false,
  groupOrder: false,
  csvImport: false,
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
  profitabilityAnalytics: false,
  menuMatrix: false,
  purchaseSuggestions: false,
  deadHourOffers: false,
};

const CLOUD_GROWTH_OVERRIDES = {
  ...CLOUD_STARTER_OVERRIDES,
  analytics: true,
  inventory: true,
  hr: true,
  upsell: true,
  repeatCustomer: true,
  loyaltyProgram: true,
  csvImport: true,
  adaptiveEta: true,
  whatsappKitchenAlerts: true,
  brainAsk: true,
  chotuFull: true,
  brainExpectedStock: true,
  brainSuggestedPar: true,
};

const CLOUD_PRO_OVERRIDES = {
  ...CLOUD_GROWTH_OVERRIDES,
  mood: true,
  kitchenNarrator: true,
  profitabilityAnalytics: true,
  menuMatrix: true,
  purchaseSuggestions: true,
  brainAsk: true,
  chotuFull: true,
  deadHourOffers: true,
  hr: true,
};

/** India prices: monthly (INR). Yearly = 10 × monthly (2 months free). */
export const PLAN_PRICES_INR = {
  starter: { monthly: 1799, yearly: 17990 },
  growth: { monthly: 4799, yearly: 47990 },
  pro: { monthly: 9599, yearly: 95990 },
  enterprise: { monthly: null, yearly: null },
  marketing: { monthly: null, yearly: 1500 },
};

/** Segment plan preset: feature overrides + tier. Used when superadmin selects a template. */
const CAFE_STARTER_OVERRIDES = {
  tableLimit: 10,
  mood: false,
  analytics: false,
  digest: false,
  delivery: false,
  waitlist: false,
  groupOrder: false,
  push: true,
  invoice: false,
  csvImport: false,
  onlinePayments: false,
  roomService: false,
  cafeMode: true,
  upsell: false,
  sizeNudge: true,
  repeatCustomer: false,
  waveKds: false,
  customerCourseTracking: false,
  kitchenNarrator: false,
  adaptiveEta: false,
  captainApp: false,
  whatsappKitchenAlerts: false,
  inventory: false,
  shiftReports: true,
  splitBill: false,
  profitabilityAnalytics: false,
  menuMatrix: false,
  purchaseSuggestions: false,
  fastPos: true,
  frequentItems: true,
};

const CAFE_GROWTH_OVERRIDES = {
  tableLimit: null,
  push: true,
  cafeMode: true,
  sizeNudge: true,
  upsell: true,
  repeatCustomer: true,
  loyaltyProgram: true,
  analytics: true,
  onlinePayments: true,
  csvImport: true,
  delivery: false,
  waveKds: false,
  kitchenNarrator: false,
  mood: false,
  digest: false,
  waitlist: false,
  groupOrder: false,
  invoice: false,
  roomService: false,
  customerCourseTracking: false,
  adaptiveEta: false,
  captainApp: false,
  whatsappKitchenAlerts: false,
  inventory: true,
  hr: true,
  shiftReports: true,
  splitBill: true,
  profitabilityAnalytics: false,
  menuMatrix: false,
  purchaseSuggestions: false,
  brainAsk: true,
  chotuFull: true,
  deadHourOffers: true,
  brainExpectedStock: true,
  brainSuggestedPar: true,
  fastPos: true,
  posVoice: true,
  frequentItems: true,
};

const QSR_STARTER_OVERRIDES = {
  tableLimit: 0,
  counterFlow: true,
  kioskMode: true,
  decisionTree: true,
  tokenBoard: true,
  fixedCombos: true,
  qsrKds: true,
  onlinePayments: true,
  invoice: true,
  push: false,
  fastPos: false,
  buildYourCombo: false,
  analytics: false,
  mood: false,
  delivery: false,
  comboSuggester: false,
  menuInsights: false,
  peakHourAlerts: false,
  dynamicPricingHints: false,
  decisionTreeOptimizer: false,
  reorderIntelligence: false,
  frequentItems: false,
  comboAnalytics: false,
};

const QSR_GROWTH_OVERRIDES = {
  ...QSR_STARTER_OVERRIDES,
  fastPos: true,
  buildYourCombo: true,
  push: true,
  analytics: true,
  frequentItems: true,
  csvImport: true,
  whatsappKitchenAlerts: true,
  menuInsights: true,
  comboSuggester: true,
  peakHourAlerts: true,
  upsell: true,
  repeatCustomer: true,
  loyaltyProgram: true,
  brainAsk: true,
  chotuFull: true,
  deadHourOffers: true,
  brainExpectedStock: true,
  brainSuggestedPar: true,
  hr: true,
};

const QSR_PRO_OVERRIDES = {
  ...QSR_GROWTH_OVERRIDES,
  posVoice: true,
  tableLimit: 20,
  delivery: true,
  mood: true,
  kitchenNarrator: true,
  profitabilityAnalytics: true,
  menuMatrix: true,
  dynamicPricingHints: true,
  decisionTreeOptimizer: true,
  reorderIntelligence: true,
  comboAnalytics: true,
  brainAsk: true,
  chotuFull: true,
  deadHourOffers: true,
  brainExpectedStock: true,
  brainSuggestedPar: true,
  hr: true,
};

/** Template key → { tier, featureOverrides, label, monthlyPrice, yearlyPrice }. */
export const SEGMENT_PLAN_TEMPLATES = {
  cafe_starter: {
    tier: 'custom',
    featureOverrides: CAFE_STARTER_OVERRIDES,
    label: 'Cafe Starter',
    monthlyPrice: 999,
    yearlyPrice: 9990,
  },
  cafe_growth: {
    tier: 'custom',
    featureOverrides: CAFE_GROWTH_OVERRIDES,
    label: 'Cafe Growth',
    monthlyPrice: 2499,
    yearlyPrice: 24990,
  },
  restaurant_starter: {
    tier: 'starter',
    featureOverrides: {},
    label: 'Restaurant Starter',
    monthlyPrice: 1799,
    yearlyPrice: 17990,
  },
  restaurant_growth: {
    tier: 'growth',
    featureOverrides: {},
    label: 'Restaurant Growth',
    monthlyPrice: 4799,
    yearlyPrice: 47990,
  },
  restaurant_pro: {
    tier: 'pro',
    featureOverrides: {},
    label: 'Restaurant Pro',
    monthlyPrice: 9599,
    yearlyPrice: 95990,
  },
  cloud_starter: {
    tier: 'custom',
    featureOverrides: CLOUD_STARTER_OVERRIDES,
    label: 'Cloud Starter',
    monthlyPrice: 1499,
    yearlyPrice: 14990,
  },
  cloud_growth: {
    tier: 'custom',
    featureOverrides: CLOUD_GROWTH_OVERRIDES,
    label: 'Cloud Growth',
    monthlyPrice: 2999,
    yearlyPrice: 29990,
  },
  cloud_pro: {
    tier: 'custom',
    featureOverrides: CLOUD_PRO_OVERRIDES,
    label: 'Cloud Pro',
    monthlyPrice: 5999,
    yearlyPrice: 59990,
  },
  qsr_starter: {
    tier: 'custom',
    featureOverrides: QSR_STARTER_OVERRIDES,
    label: 'QSR Starter',
    monthlyPrice: 999,
    yearlyPrice: 9990,
  },
  qsr_growth: {
    tier: 'custom',
    featureOverrides: QSR_GROWTH_OVERRIDES,
    label: 'QSR Growth',
    monthlyPrice: 2499,
    yearlyPrice: 24990,
  },
  qsr_pro: {
    tier: 'custom',
    featureOverrides: QSR_PRO_OVERRIDES,
    label: 'QSR Pro',
    monthlyPrice: 4499,
    yearlyPrice: 44990,
  },
};

export function applySegmentTemplate(templateKey) {
  return SEGMENT_PLAN_TEMPLATES[templateKey] || null;
}

const RESTAURANT_SEGMENTS_FOR_PLAN_TEMPLATES = ['restro', 'restro_hotel', 'bar_restro', 'bar_restro_hotel'];

/**
 * Superadmin / API: segment must match bundle template family.
 * @param {string} templateKey - e.g. qsr_growth
 * @param {string|null|undefined} segment - restaurant.segment
 */
export function isPlanTemplateAllowedForSegment(templateKey, segment) {
  if (!templateKey || templateKey === 'custom') return true;
  if (!SEGMENT_PLAN_TEMPLATES[templateKey]) return false;
  if (templateKey.startsWith('qsr_')) return segment === 'qsr';
  if (templateKey.startsWith('cafe_')) return segment === 'cafe';
  if (templateKey.startsWith('cloud_')) return segment === 'cloud_kitchen';
  if (templateKey.startsWith('restaurant_')) {
    return RESTAURANT_SEGMENTS_FOR_PLAN_TEMPLATES.includes(segment);
  }
  return false;
}

/** Starter: kitchen + manager + cashier. Growth+: kitchen, manager, supervisor, cashier, captain. */
export function getAllowedStaffRoles(restaurant) {
  const tier = (restaurant?.plan?.tier || 'starter').toLowerCase();
  if (tier === 'starter') return ['kitchen', 'manager', 'cashier'];
  return ['kitchen', 'manager', 'supervisor', 'cashier', 'captain', 'accountant'];
}

/**
 * Which features are live for a restaurant, resolved through three layers that
 * answer three different questions:
 *
 *   1. `plan.tier`              — what the store pays for
 *   2. `plan.featureOverrides`  — what we granted or revoked by hand (support)
 *   3. `settings.smartFeatures` — what the OWNER chose to switch off
 *
 * The owner's layer can only ever SUBTRACT. A checkbox that switched a feature ON
 * would let any store grant itself anything it had not paid for, so `true` there is
 * deliberately inert — only an explicit `false` does anything. That also makes the
 * layer safe to deploy: every store today has no `smartFeatures` map, so every
 * store resolves exactly as it did before this existed.
 */
export function getPlanFeatures(restaurant) {
  const tier = (restaurant?.plan?.tier || 'starter').toLowerCase();
  const base = { ...(PLAN_FEATURES[tier] || PLAN_FEATURES.starter) };
  const baseKeys = Object.keys(PLAN_FEATURES.starter);
  const overrides = restaurant?.plan?.featureOverrides;
  if (overrides && typeof overrides === 'object') {
    for (const key of Object.keys(overrides)) {
      if (!baseKeys.includes(key)) continue;
      if ((key === 'tableLimit' || key === 'orderLimit') && (typeof overrides[key] === 'number' || overrides[key] === null)) {
        base[key] = overrides[key];
      } else if (typeof overrides[key] === 'boolean') {
        base[key] = overrides[key];
      }
    }
  }

  // Owner opt-outs last, so an owner switching something off wins over a hand
  // grant — their choice is the more specific and more recent one. Arrays are
  // objects too, hence the explicit shape check.
  const optOuts = restaurant?.settings?.smartFeatures;
  if (optOuts && typeof optOuts === 'object' && !Array.isArray(optOuts)) {
    for (const key of Object.keys(optOuts)) {
      // tableLimit/orderLimit are commercial quantities, never owner switches.
      if (!baseKeys.includes(key) || key === 'tableLimit' || key === 'orderLimit') continue;
      if (optOuts[key] === false) base[key] = false;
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
