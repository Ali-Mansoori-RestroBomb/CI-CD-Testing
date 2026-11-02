/**
 * Mirror of server plan features for UI gating. Keep in sync with server/src/config/plans.js
 * Segment-based: Cafe / Restaurant bundles + custom tier.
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

export const PLAN_FEATURES = {
  starter: {
    ...ALL_FALSE,
    marketingKit: true,
    tableLimit: 15,
    push: true,
    splitBill: true,
  },
  growth: {
    tableLimit: null,
    orderLimit: null,
    mood: true,
    analytics: true,
    digest: true,
    whatsapp: true,
    offlineMode: true,
    marketingKit: true,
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
    mood: true,
    analytics: true,
    digest: true,
    whatsapp: true,
    offlineMode: true,
    marketingKit: true,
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
    mood: true,
    analytics: true,
    digest: true,
    whatsapp: true,
    offlineMode: true,
    marketingKit: true,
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
  },
  marketing: {
    ...ALL_FALSE,
    tableLimit: 0,
    orderLimit: null,
    marketingKit: true,
  },
};

export const PLAN_PRICES_INR = {
  starter: { monthly: 1799, yearly: 17990 },
  growth: { monthly: 4799, yearly: 47990 },
  pro: { monthly: 9599, yearly: 95990 },
  enterprise: { monthly: null, yearly: null },
};

/** Cloud kitchen plan template keys for superadmin. */
export const CLOUD_TEMPLATE_KEYS = ['cloud_starter', 'cloud_growth', 'cloud_pro'];

/** QSR segment plan template keys for superadmin. */
export const QSR_TEMPLATE_KEYS = ['qsr_starter', 'qsr_growth', 'qsr_pro'];

/** Cafe segment templates (superadmin). */
export const CAFE_TEMPLATE_KEYS = ['cafe_starter', 'cafe_growth'];

/** Full-service restaurant segment templates (superadmin). */
export const RESTAURANT_TEMPLATE_KEYS = ['restaurant_starter', 'restaurant_growth', 'restaurant_pro'];

const RESTAURANT_SEGMENTS = ['restro', 'restro_hotel', 'bar_restro', 'bar_restro_hotel'];

/**
 * Valid plan template keys for a segment (includes 'custom'). Single source for superadmin + validation.
 */
export function getValidTemplateKeysForSegment(segment) {
  if (segment === 'cafe') return [...CAFE_TEMPLATE_KEYS, 'custom'];
  if (segment === 'qsr') return [...QSR_TEMPLATE_KEYS, 'custom'];
  if (segment === 'cloud_kitchen') return [...CLOUD_TEMPLATE_KEYS, 'custom'];
  if (RESTAURANT_SEGMENTS.includes(segment)) return [...RESTAURANT_TEMPLATE_KEYS, 'custom'];
  /* No segment or "other": bundle templates require a segment; use Custom or set segment first. */
  if (!segment || segment === 'other') return ['custom'];
  return ['custom'];
}

/** True if chosen template is allowed for restaurant segment (custom / empty always ok). */
export function isPlanTemplateKeyValidForSegment(templateKey, segment) {
  if (!templateKey || templateKey === 'custom') return true;
  return getValidTemplateKeysForSegment(segment || '').includes(templateKey);
}

/** Segment plan templates for superadmin picker. Keys and featureOverrides must match server. */
export const SEGMENT_PLAN_TEMPLATES = {
  cafe_starter: {
    tier: 'custom',
    label: 'Cafe Starter',
    monthlyPrice: 999,
    yearlyPrice: 9990,
    featureOverrides: {
      tableLimit: 10,
      push: true,
      cafeMode: true,
      sizeNudge: true,
      shiftReports: true,
      fastPos: true,
      frequentItems: true,
    },
  },
  cafe_growth: {
    tier: 'custom',
    label: 'Cafe Growth',
    monthlyPrice: 2499,
    yearlyPrice: 24990,
    featureOverrides: {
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
      inventory: true,
      hr: true,
      shiftReports: true,
      splitBill: true,
      brainAsk: true,
      chotuFull: true,
      deadHourOffers: true,
      brainExpectedStock: true,
      brainSuggestedPar: true,
      fastPos: true,
      posVoice: true,
      frequentItems: true,
    },
  },
  restaurant_starter: {
    tier: 'starter',
    label: 'Restaurant Starter',
    monthlyPrice: 1799,
    yearlyPrice: 17990,
    featureOverrides: {},
  },
  restaurant_growth: {
    tier: 'growth',
    label: 'Restaurant Growth',
    monthlyPrice: 4799,
    yearlyPrice: 47990,
    featureOverrides: {},
  },
  restaurant_pro: {
    tier: 'pro',
    label: 'Restaurant Pro',
    monthlyPrice: 9599,
    yearlyPrice: 95990,
    featureOverrides: {},
  },
  cloud_starter: {
    tier: 'custom',
    label: 'Cloud Starter',
    monthlyPrice: 1499,
    yearlyPrice: 14990,
    featureOverrides: {
      tableLimit: 0,
      delivery: true,
      onlinePayments: true,
      push: true,
      shiftReports: true,
      splitBill: true,
      invoice: true,
    },
  },
  cloud_growth: {
    tier: 'custom',
    label: 'Cloud Growth',
    monthlyPrice: 2999,
    yearlyPrice: 29990,
    featureOverrides: {
      tableLimit: 0,
      delivery: true,
      onlinePayments: true,
      push: true,
      shiftReports: true,
      splitBill: true,
      invoice: true,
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
      deadHourOffers: false,
      brainExpectedStock: true,
      brainSuggestedPar: true,
    },
  },
  cloud_pro: {
    tier: 'custom',
    label: 'Cloud Pro',
    monthlyPrice: 5999,
    yearlyPrice: 59990,
    featureOverrides: {
      tableLimit: 0,
      delivery: true,
      onlinePayments: true,
      push: true,
      shiftReports: true,
      splitBill: true,
      invoice: true,
      analytics: true,
      inventory: true,
      hr: true,
      upsell: true,
      repeatCustomer: true,
      loyaltyProgram: true,
      csvImport: true,
      adaptiveEta: true,
      whatsappKitchenAlerts: true,
      mood: true,
      kitchenNarrator: true,
      profitabilityAnalytics: true,
      menuMatrix: true,
      purchaseSuggestions: true,
      brainAsk: true,
      chotuFull: true,
      deadHourOffers: true,
      brainExpectedStock: true,
      brainSuggestedPar: true,
    },
  },
  qsr_starter: {
    tier: 'custom',
    label: 'QSR Starter',
    monthlyPrice: 999,
    yearlyPrice: 9990,
    featureOverrides: QSR_STARTER_OVERRIDES,
  },
  qsr_growth: {
    tier: 'custom',
    label: 'QSR Growth',
    monthlyPrice: 2499,
    yearlyPrice: 24990,
    featureOverrides: QSR_GROWTH_OVERRIDES,
  },
  qsr_pro: {
    tier: 'custom',
    label: 'QSR Pro',
    monthlyPrice: 4499,
    yearlyPrice: 44990,
    featureOverrides: QSR_PRO_OVERRIDES,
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
  if (segment === 'cloud_kitchen') return `Cloud ${capitalize(plan?.tier || 'starter')}`;
  if (segment === 'qsr') return `QSR ${capitalize(plan?.tier || 'starter')}`;
  return `${capitalize(plan?.tier || 'starter')} Plan`;
}

/**
 * MIRRORS `server/src/config/plans.js:getPlanFeatures`. Three layers: the tier the
 * store pays for, the overrides support granted or revoked by hand, then the
 * owner's own opt-outs from the Smart Features screen.
 *
 * The owner layer can only SUBTRACT — a `true` there grants nothing, or a store
 * could switch on anything it had not paid for. Keep this identical to the server:
 * a drift shows a feature as live in the UI that the API then refuses, which reads
 * as "the button does nothing". `plans.smartFeatures.test.js` pins the two together.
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
  const optOuts = restaurant?.settings?.smartFeatures;
  if (optOuts && typeof optOuts === 'object' && !Array.isArray(optOuts)) {
    for (const key of Object.keys(optOuts)) {
      if (!baseKeys.includes(key) || key === 'tableLimit' || key === 'orderLimit') continue;
      if (optOuts[key] === false) base[key] = false;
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
export const FEATURE_KEYS_AI = ['kitchenNarrator', 'captainApp', 'whatsappKitchenAlerts', 'brainAsk', 'deadHourOffers', 'brainExpectedStock', 'brainSuggestedPar'];
export const FEATURE_KEYS_ANALYTICS = ['analytics', 'csvImport', 'digest', 'push', 'mood'];
export const FEATURE_KEYS_POS_INVENTORY = ['inventory', 'shiftReports', 'splitBill', 'profitabilityAnalytics', 'menuMatrix', 'purchaseSuggestions'];

/** QSR / counter-specific toggles (superadmin); not shown in Cafe/Restaurant groups. */
export const FEATURE_KEYS_QSR = [
  'counterFlow',
  'kioskMode',
  'decisionTree',
  'tokenBoard',
  'fixedCombos',
  'qsrKds',
  'fastPos',
  'posVoice',
  'buildYourCombo',
  'frequentItems',
  'peakHourAlerts',
  'comboSuggester',
  'menuInsights',
  'dynamicPricingHints',
  'decisionTreeOptimizer',
  'comboAnalytics',
  'reorderIntelligence',
];

/**
 * Superadmin feature checkbox groups by segment. QSR omits Cafe/Restaurant intelligence rows.
 * @returns {Array<[string, string[]]>}
 */
export function getSuperadminFeatureGroups(segment) {
  const ordering = ['Ordering & service', FEATURE_KEYS_ORDERING];
  const cafe = ['Cafe intelligence', FEATURE_KEYS_CAFE];
  const restaurant = ['Restaurant intelligence', FEATURE_KEYS_RESTAURANT];
  const qsr = ['QSR & counter', FEATURE_KEYS_QSR];
  const ai = ['AI features (requires AI budget)', FEATURE_KEYS_AI];
  const analytics = ['Analytics & tools', FEATURE_KEYS_ANALYTICS];
  const pos = ['POS & Inventory', FEATURE_KEYS_POS_INVENTORY];

  if (segment === 'qsr') {
    return [ordering, qsr, ai, analytics, pos];
  }
  return [ordering, cafe, restaurant, ai, analytics, pos];
}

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
  brainAsk: 'Ask your restaurant (owner AI Q&A)',
  deadHourOffers: 'Auto dead-hour offers (Brain)',
  brainExpectedStock: 'Brain expected stock (live variance vs. recipes)',
  brainSuggestedPar: 'Brain suggested par (nightly reorder point)',
  adaptiveEta: 'Adaptive ETA learning',
  captainApp: 'Captain App',
  whatsappKitchenAlerts: 'WhatsApp kitchen alerts',
  whatsapp: 'WhatsApp (e-bill + daily Pulse)',
  inventory: 'Inventory management (ingredients, suppliers, recipes, POs, waste)',
  shiftReports: 'Shift close / Z-Report',
  splitBill: 'Split bill',
  profitabilityAnalytics: 'Per-dish profitability analytics',
  menuMatrix: 'Menu engineering matrix (Star/Plow Horse/Puzzle/Dog)',
  purchaseSuggestions: 'Smart purchase suggestions (AI-based reorder)',
  counterFlow: 'Counter / QR ordering flow',
  kioskMode: 'Tablet kiosk URL',
  decisionTree: 'Guided ordering decision tree',
  tokenBoard: 'TV token display',
  fixedCombos: 'Fixed combo meals (Type A)',
  qsrKds: 'QSR counter KDS (Make Next)',
  fastPos: 'Fast POS tile screen',
  posVoice: 'Voice ordering (Sling)',
  buildYourCombo: 'Build-your-combo templates (Type B)',
  comboSuggester: 'AI combo suggestions',
  menuInsights: 'Smart menu insights (AI)',
  peakHourAlerts: 'Peak hour prep alerts',
  dynamicPricingHints: 'Dynamic pricing hints (AI)',
  decisionTreeOptimizer: 'Decision tree dropout analytics',
  reorderIntelligence: 'Repeat customer intelligence',
  comboAnalytics: 'Combo performance analytics',
  frequentItems: 'POS frequent items panel',
};

/** One-line descriptions for tooltips (superadmin, marketing). */
export const FEATURE_DESCRIPTIONS = {
  mood: 'AI suggests dishes based on customer mood picked at start of order.',
  analytics: 'Revenue, order volume, dish performance, and trend charts.',
  digest: 'Weekly AI briefing: observations, analysis, and recommended actions.',
  delivery: 'COD delivery orders with rider assignment and Fleet PWA.',
  waitlist: 'Queue management, table assignment, and merged tables.',
  groupOrder: 'Shared cart — multiple customers add to one order.',
  push: 'Web push for order status and marketing campaigns.',
  invoice: 'GST-compliant PDF invoice and email to customer.',
  csvImport: 'Bulk import menu items from CSV file.',
  onlinePayments: 'Razorpay, Cashfree, PhonePe, Paytm integration.',
  roomService: 'Hotel room ordering with captain approval flow.',
  cafeMode: 'Counter-style: batch by item, Make Next KDS, queue view.',
  upsell: 'AI and rule-based add-on suggestions at cart and checkout.',
  sizeNudge: 'Inline size/variant buttons to nudge Half/Full, etc.',
  repeatCustomer: '"Your Usual?" prompt for returning customers.',
  waveKds: 'Course-based cooking stages (Starters → Mains → Drinks).',
  customerCourseTracking: 'PWA shows progress bar for course completion.',
  kitchenNarrator: 'Claude AI reads order aloud on KDS for hands-free.',
  brainAsk: 'Natural-language questions in the dashboard: sales, menu, reviews; optional confirmable actions.',
  deadHourOffers: 'During slow weekday hours, the Brain may create a short-lived discount offer and notify staff.',
  brainExpectedStock: 'Live expected-stock column on Inventory compares counted stock vs. recipe-based expectation to flag variance.',
  brainSuggestedPar: 'Nightly brain computes a suggested minimum stock per ingredient from 28-day usage × supplier lead time; one-tap accept.',
  adaptiveEta: 'ETA learns from your kitchen’s actual prep times.',
  captainApp: 'Approve or reject room service orders before kitchen.',
  whatsappKitchenAlerts: 'WhatsApp alerts to kitchen on new orders.',
  inventory: 'Ingredients, recipes, suppliers, POs, and waste logs.',
  shiftReports: 'Z-Report for shift close and daily reconciliation.',
  splitBill: 'Split order total across multiple payers.',
  profitabilityAnalytics: 'Per-dish cost, margin, and profit analysis.',
  menuMatrix: 'Star / Plow Horse / Puzzle / Dog menu engineering.',
  purchaseSuggestions: 'AI reorder suggestions based on usage trends.',
  counterFlow: 'Customers order at counter via QR or staff.',
  kioskMode: 'Dedicated always-on tablet ordering URL.',
  decisionTree: 'Owner-built questions that narrow menu categories.',
  tokenBoard: 'Full-screen TV board for preparing / ready tokens.',
  fixedCombos: 'Bundle menu items at a set combo price.',
  qsrKds: 'Kitchen display optimized for counter tokens and batches.',
  fastPos: 'Large-tile POS for fastest counter punching.',
  posVoice: 'Hands-free voice ordering on Fast POS — Sling listens, adds, and punches.',
  buildYourCombo: 'Customers pick one item per step at template price.',
  comboSuggester: 'AI suggests new combo templates from order patterns.',
  menuInsights: 'Actionable patterns from order history.',
  peakHourAlerts: 'Alerts before predicted busy periods.',
  dynamicPricingHints: 'AI suggestions for pricing and capacity.',
  decisionTreeOptimizer: 'See where customers drop off in guided flow.',
  reorderIntelligence: 'Insights and PWA hints for repeat guests.',
  comboAnalytics: 'Which combos sell and margin views.',
  frequentItems: 'Top items from last 7 days on POS.',
};

/** Base monthly price (INR) for custom plan builder. */
export const BASE_PRICE_CUSTOM = 699;

/** Per-feature add-on monthly price (INR) for itemized price chart. Use 0 for "included in base". */
export const FEATURE_PRICES_INR = {
  mood: 200,
  analytics: 300,
  digest: 100,
  delivery: 200,
  waitlist: 100,
  groupOrder: 50,
  push: 50,
  invoice: 50,
  csvImport: 50,
  onlinePayments: 200,
  roomService: 100,
  cafeMode: 150,
  upsell: 250,
  sizeNudge: 0,
  repeatCustomer: 100,
  waveKds: 300,
  customerCourseTracking: 50,
  kitchenNarrator: 300,
  brainAsk: 150,
  deadHourOffers: 100,
  brainExpectedStock: 100,
  brainSuggestedPar: 100,
  adaptiveEta: 50,
  captainApp: 100,
  whatsappKitchenAlerts: 50,
  inventory: 300,
  shiftReports: 100,
  splitBill: 50,
  profitabilityAnalytics: 350,
  menuMatrix: 250,
  purchaseSuggestions: 250,
  counterFlow: 0,
  kioskMode: 0,
  decisionTree: 100,
  tokenBoard: 0,
  fixedCombos: 0,
  qsrKds: 0,
  fastPos: 200,
  posVoice: 200, // TODO(pricing)
  buildYourCombo: 150,
  comboSuggester: 100,
  menuInsights: 150,
  peakHourAlerts: 80,
  dynamicPricingHints: 120,
  decisionTreeOptimizer: 100,
  reorderIntelligence: 100,
  comboAnalytics: 100,
  frequentItems: 0,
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
