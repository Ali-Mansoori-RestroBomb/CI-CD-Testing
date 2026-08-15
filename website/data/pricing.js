/**
 * Plans and prices, derived from the product's own gating config.
 *
 * Every price and every bullet below was checked against
 * `server/src/config/plans.js` — `PLAN_PRICES_INR`, `PLAN_FEATURES` and
 * `SEGMENT_PLAN_TEMPLATES`. That file is the single source of truth for what a
 * paying restaurant can actually open, and a pricing page that disagrees with
 * it is not a marketing problem, it is a refund.
 *
 * What the previous version of this file got wrong, kept here so it is not
 * reintroduced:
 *
 *   - It sold a "Pro Chain" cafe plan at ₹4,999. There is no cafe_pro
 *     template. Cafe has exactly two: cafe_starter and cafe_growth.
 *   - It had no QSR pricing at all, though qsr_starter, qsr_growth and
 *     qsr_pro exist at ₹999 / ₹2,499 / ₹4,499 — a whole segment we sell to
 *     with no price on the site.
 *   - It listed "Returning customer detection" under Restaurant Starter.
 *     `repeatCustomer` is false on the starter tier; the buyer would have
 *     paid and not found it.
 *   - It said Cafe Growth excludes "AI features". `brainAsk`,
 *     `deadHourOffers`, `brainExpectedStock` and `brainSuggestedPar` are all
 *     true on cafe_growth. The exclusion was scarier than the truth and also
 *     wrong.
 *   - It used emoji as bullet icons, against a standing rule on this project,
 *     and claimed a "99.9% SLA" that nothing in the codebase backs.
 *
 * Claims deliberately NOT made here, because the code does not support them:
 * white-label PWA, custom domain, an explicit "up to 5 branches" limit, and
 * any uptime figure. Multi-outlet itself is real — outlets sit under a group
 * with its own owner login — so that is what Pro says instead.
 */

/** Yearly is 10 × monthly across every tier — see PLAN_PRICES_INR. */
export const ANNUAL_MONTHS_FREE = 2;

/* What every plan includes, at every price. Stated once rather than repeated
   into each card, where it would pad three tiers into looking identical. */
export const IN_EVERY_PLAN = [
  'Counter billing on a phone, tablet or laptop you already own',
  'QR ordering — the guest orders from their own browser, no app',
  'The kitchen display, on any screen with a browser',
  'Thermal printing through the print agent, over Bluetooth or your network',
  'GST-compliant bills, and the day’s cash register',
  'Your menu with photos, variants, add-ons and combos',
  'Reviews and complaints, with the complaint escalating if nobody answers',
  'Unlimited devices and unlimited staff logins',
  'Every plan monthly, no lock-in, and your data exportable on the way out',
];

export const SEGMENTS = [
  {
    key: 'cafe',
    label: 'Cafe',
    blurb: 'Counter-led, drinks-heavy, people waiting at the till rather than sitting down to a menu.',
    plans: [
      {
        tier: 'cafe_starter',
        name: 'Cafe Starter',
        price: '₹999',
        period: '/mo',
        tagline: 'Up to 10 tables or spots',
        adds: [
          'Cafe mode on the kitchen board — the same drink batched across tickets',
          'Fast POS at the counter, with keyboard shortcuts',
          'Frequent items pinned where your hand already goes',
          'Size nudge — the upsell to the larger cup, offered every time',
          'Web push and shift reports',
        ],
        notYet: ['Analytics', 'Inventory', 'Online payments', 'The brain'],
      },
      {
        tier: 'cafe_growth',
        name: 'Cafe Growth',
        price: '₹2,499',
        period: '/mo',
        tagline: 'Unlimited tables or spots',
        badge: 'Most chosen',
        highlight: true,
        adds: [
          'Everything in Cafe Starter, with the table limit removed',
          'Full analytics, including what each dish leaves you',
          'Inventory with recipes, and stock that moves as you sell',
          'Ask your restaurant — the brain answers questions in plain language',
          'Dead-hour offers, expected stock and suggested reorder levels',
          'Upsell suggestions, repeat-customer detection and a loyalty programme',
          'Online payments, split bills and CSV menu import',
        ],
        notYet: ['Delivery', 'Kitchen narrator', 'Course tracking'],
      },
    ],
    note: 'A cafe that opens a second outlet moves onto the Restaurant plans, where the multi-outlet features live.',
  },

  {
    key: 'qsr',
    label: 'QSR',
    blurb: 'Order at the counter or the kiosk, take a token, sit anywhere. Speed is the product.',
    plans: [
      {
        tier: 'qsr_starter',
        name: 'QSR Starter',
        price: '₹999',
        period: '/mo',
        tagline: 'Counter and kiosk',
        adds: [
          'Counter flow — the punch screen built for a queue',
          'Self-order kiosk mode, which resets itself between guests',
          'Decision tree — the guided "what goes with it" prompts',
          'Token board for pickup, on any screen',
          'Fixed combos, QSR kitchen board, online payments and GST invoices',
        ],
        notYet: ['Analytics', 'Build-your-own combos', 'The brain', 'Delivery'],
      },
      {
        tier: 'qsr_growth',
        name: 'QSR Growth',
        price: '₹2,499',
        period: '/mo',
        tagline: 'The numbers and the brain',
        badge: 'Most chosen',
        highlight: true,
        adds: [
          'Everything in QSR Starter',
          'Full analytics, menu insights and peak-hour alerts',
          'Build-your-own combos, and a suggester that proposes them',
          'Ask your restaurant, dead-hour offers, expected stock, suggested pars',
          'Upsell, repeat customers and a loyalty programme',
          'Fast POS, WhatsApp kitchen alerts and CSV import',
        ],
        notYet: ['Delivery', 'Dynamic pricing hints', 'Combo analytics'],
      },
      {
        tier: 'qsr_pro',
        name: 'QSR Pro',
        price: '₹4,499',
        period: '/mo',
        tagline: 'Everything switched on',
        adds: [
          'Everything in QSR Growth, with nothing held back',
          'Your own delivery, with your riders and your rider app',
          'Combo analytics and decision-tree optimisation',
          'Dynamic pricing hints and reorder intelligence',
          'Mood engine, kitchen narrator, profitability analytics and the menu matrix',
        ],
      },
    ],
  },

  {
    key: 'cloud_kitchen',
    label: 'Cloud kitchen',
    blurb: 'No dining room. A link, a kitchen, and riders — yours or an aggregator’s.',
    plans: [
      {
        tier: 'cloud_starter',
        name: 'Cloud Starter',
        price: '₹1,499',
        period: '/mo',
        tagline: 'Your link and your riders',
        adds: [
          'Your own ordering link, with delivery charge and minimum order',
          'Delivery orders end to end — assign a rider, the customer follows it',
          'Your rider app: a phone login, nothing to install',
          'Online payments, split bills, GST invoices and shift reports',
        ],
        notYet: ['Analytics', 'Inventory', 'The brain'],
      },
      {
        tier: 'cloud_growth',
        name: 'Cloud Growth',
        price: '₹2,999',
        period: '/mo',
        tagline: 'Analytics and inventory',
        badge: 'Most chosen',
        highlight: true,
        adds: [
          'Everything in Cloud Starter',
          'Full analytics and recipe-linked inventory',
          'Ask your restaurant, expected stock and suggested reorder levels',
          'Adaptive delivery ETA that learns from your actual times',
          'WhatsApp kitchen alerts, upsell, repeat customers and loyalty',
          'CSV menu import',
        ],
        notYet: ['Mood engine', 'Kitchen narrator', 'Profitability analytics', 'Menu matrix'],
      },
      {
        tier: 'cloud_pro',
        name: 'Cloud Pro',
        price: '₹5,999',
        period: '/mo',
        tagline: 'The full brain',
        adds: [
          'Everything in Cloud Growth',
          'Mood engine and the kitchen narrator',
          'Profitability analytics, the menu matrix and purchase suggestions',
          'Dead-hour offers',
        ],
      },
    ],
  },

  {
    key: 'restaurant',
    label: 'Restaurant',
    blurb: 'Tables, a floor to run, courses to time. Includes bars, hotels and room service.',
    plans: [
      {
        tier: 'starter',
        name: 'Starter',
        price: '₹1,799',
        period: '/mo',
        tagline: 'Up to 15 tables',
        adds: [
          'The live floor map, and the whole of what every plan includes',
          'Split bills and web push',
          'The Marketing Kit — Google reviews and your own customer list',
        ],
        notYet: ['Analytics', 'Inventory', 'Delivery', 'Waitlist', 'The brain', 'Invoice PDF'],
      },
      {
        tier: 'growth',
        name: 'Growth',
        price: '₹4,799',
        period: '/mo',
        tagline: 'Unlimited tables',
        badge: 'Most chosen',
        highlight: true,
        adds: [
          'Everything in Starter, with the table limit removed',
          'Full analytics, recipe-linked inventory and profit and loss',
          'The brain: ask your restaurant, dead-hour offers, expected stock, suggested pars',
          'Mood engine and the weekly digest',
          'Your own delivery, with your riders and rider app',
          'Waitlist, group ordering, room service and course tracking',
          'Wave KDS, adaptive ETA, upsell, loyalty and repeat customers',
          'Offline mode, WhatsApp, invoice PDFs, online payments and CSV import',
        ],
        notYet: ['Kitchen narrator', 'Captain app', 'Profitability analytics', 'Menu matrix'],
      },
      {
        tier: 'pro',
        name: 'Pro',
        price: '₹9,599',
        period: '/mo',
        tagline: 'Several outlets, everything on',
        adds: [
          'Everything in Growth, with nothing held back',
          'Outlets under one group, with a group owner login over all of them',
          'Kitchen narrator and the captain app',
          'Profitability analytics, the menu matrix and purchase suggestions',
          'WhatsApp kitchen alerts',
        ],
      },
      {
        tier: 'enterprise',
        name: 'Enterprise',
        price: 'Let’s talk',
        period: '',
        tagline: 'Beyond a handful of outlets',
        adds: [
          'Everything in Pro',
          'Priced against what you actually run rather than off a list',
          'Integration work against your existing systems where you need it',
        ],
        cta: 'Talk to us',
      },
    ],
    note: 'Bars, hotel restaurants and hotel bars all price as Restaurant — room service is a Growth feature, not a separate product.',
  },
];

export const PRICING_FAQS = [
  {
    q: 'Is the price per outlet or per device?',
    a: 'Per outlet. Put it on the counter, the kitchen screen, a kiosk at the till and every manager’s phone without the number moving. Staff logins are unlimited too.',
  },
  {
    q: 'What does paying yearly save?',
    a: 'Two months. A year is ten times the monthly price on every plan, so ₹2,499 a month is ₹24,990 for the year rather than ₹29,988.',
  },
  {
    q: 'Are we locked in?',
    a: 'No. Every plan is monthly. If you leave, you export your menu, orders, customers and stock and take them with you.',
  },
  {
    q: 'What if we outgrow the plan mid-month?',
    a: 'Tell us and we move you up — the features switch on the same day and the billing follows. Nothing has to be reinstalled or set up again.',
  },
  {
    q: 'Is there a setup fee, or hardware to buy?',
    a: 'No setup fee. It runs on the phone, tablet or laptop already behind your counter. If you want thermal printing you need a printer, and if you already have one it very likely works.',
  },
  {
    q: 'Which one is right for us?',
    a: 'If you have tables and a floor to run, the Restaurant plans. If people order at a till and take a token, QSR. If it is drinks-led over a counter, Cafe. If there is no dining room at all, Cloud kitchen. If two of those describe you, book fifteen minutes and we will say which one honestly fits.',
  },
];
