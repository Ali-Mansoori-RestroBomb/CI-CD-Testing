import stats from './stats.json';

/** All copy + config for the revamped pages. Edit copy here, not in components. */
export const SITE = {
  claim: 'One system to run your entire restaurant.',
  whatsapp: {
    number: '', // digits incl. country code, e.g. '919876543210'. Empty = WhatsApp buttons hidden.
    prefill: 'Hi RestroBomb! I want a demo for my outlet.',
  },
  announcement: {
    badge: 'Coming soon',
    text: 'Just talk to your POS — meet Chotu, voice ordering.',
    href: '/features/ai-engine',
  },
  stats: [
    { label: 'outlets live', value: stats.outletsLive, suffix: '+' },
    { label: 'orders processed', value: stats.ordersProcessed, suffix: '+' },
    { label: 'bills generated', value: stats.billsGenerated, suffix: '+' },
  ],
  customers: [
    '9 Teas', 'K-Town', 'Kebabji', 'Suto', 'Hira', 'Zaatar', 'Vindhya', 'Sip & Kush',
  ],
  hero: {
    eyebrow: 'The restaurant brain · 23 skills, always on',
    headline: 'Every other POS\nhands you a report.\nOurs hands you',
    headlineAccent: 'the fix.',
    sub: 'Ranked by the rupees at stake, written the way your manager would say it — with the button that does it already attached.',
    ctaPrimary: 'Book a demo',
    ctaSecondary: 'Watch the brain work',
  },
  counterFlow: {
    eyebrow: 'One order, end to end',
    title: 'Tap a spot. Take the order. Done.',
    sub: 'Real screens from the running product — every pixel captured, none of it drawn.',
    note: 'Demo data',
  },
  /* The four ways an order arrives — counter, table QR, delivery, kiosk —
     read as one run. Every claim here has a frame behind it; if a sentence
     cannot be pointed at on a captured screen, it does not belong. */
  guestOrder: {
    eyebrow: 'The order takes itself',
    title: 'The guest orders from their own phone.',
    sub: 'They scan the code on the table. No app to install, no waiter standing there waiting, nothing lost between the table and the kitchen.',
    note: 'Demo data',
  },
  delivery: {
    eyebrow: 'Delivery you own',
    title: 'Your delivery. Your rider. Your margin.',
    // Says out loud that the ordering half is the same screens as the section
    // above, which is why this one does not show them again.
    sub: 'They order from a link of your own — the same menu as the table QR. Everything after that is yours too: it lands in your delivery lane, you assign your own rider from your phone, and they run it in your app. No marketplace account, no commission on the way through, and the customer stays yours to message.',
    note: 'Demo data',
  },
  kiosk: {
    eyebrow: 'The counter that runs itself',
    title: 'A tablet takes the order while you make it.',
    sub: 'Self-order at the counter — with the upsell, the tip and the token built in. It resets itself between guests and locks behind a PIN so nobody wanders out of it.',
    note: 'Demo data',
  },
  brain: {
    eyebrow: 'The brain',
    title: 'The consultant you were never going to hire.',
    sub: 'A good one reads yesterday, finds the thing quietly costing you money, and tells you what to change. Ours does that every morning on your own numbers — and attaches the button that does it.',
    // The honest boundary of the claim, stated on the page rather than buried.
    caveat: 'It reads your own data. It does not invent numbers, and it never acts without you pressing the button.',
    contrast: {
      them: {
        title: 'A consultant',
        points: [
          'Comes in for a week, reads your books, leaves a deck.',
          'The findings are as fresh as the day they walked out.',
          'Doing the work is still your problem.',
        ],
      },
      us: {
        title: 'This',
        points: [
          'Reads the same database that just billed the table.',
          'Every morning, ranked by the rupees at stake.',
          'The button that fixes it is attached to the finding.',
        ],
      },
    },
    skillsTitle: 'Twelve of them have a screen of their own.',
    skills: [
      { name: 'Pulse', line: 'The day so far, in a sentence — and what to do about it.' },
      { name: 'Menu Doctor', line: 'Which dishes earn, which just take up space on the menu.' },
      { name: 'Prep Predictor', line: 'How much to prep today, from how the last four weeks actually went.' },
      { name: 'Inventory Alerts', line: 'What runs out before service does.' },
      { name: 'Bottlenecks', line: 'Where the kitchen loses its minutes.' },
      { name: 'Pricing', line: 'What a dish should cost, given what it costs you.' },
      { name: 'Offer Engine', line: 'The offer worth running in a dead hour — and who to send it to.' },
      { name: 'Churn', line: 'The regulars who quietly stopped coming.' },
      { name: 'Staff Insights', line: 'Who is carrying the shift, and who is not.' },
      { name: 'Complaint Patterns', line: 'The same complaint, for the third time this week.' },
      { name: 'Revenue Forecast', line: 'Where this week ends if nothing changes.' },
      { name: 'Ask', line: 'Anything, in your own words — “what did Tuesday evening make?”' },
    ],
  },
  marketing: {
    eyebrow: 'It doesn’t stop at the bill',
    title: 'The part a billing machine doesn’t do.',
    sub: 'Reviews, WhatsApp and your own customer list — the marketing you keep meaning to get to. Every morning it hands you the one thing worth doing today, already written.',
    note: 'Demo data',
  },
  compare: {
    eyebrow: 'The honest comparison',
    title: 'Why we’re not Petpooja.',
    sub: 'They are a billing machine with software around it. Everything above this line — the guest’s phone, your own delivery, the kiosk, the brain, the marketing — is the difference, and it is all one system rather than five bills.',
    quotesNote: 'Verified reviews on Capterra, SoftwareSuggest and TrustRadius, 2024–2025. Quoted as published.',
  },
  trustLine: 'Running live in Mumbai’s cafes and restaurants',
  // Feature slider — each item is a problem the owner feels + how RestroBomb solves it.
  features: [
    { key: 'pos', title: 'Fast POS', panel: 'pos', problem: 'Billing crawls at rush hour and the queue backs up to the door.', solution: 'Hotkey counter billing punches an order in seconds — cash, UPI or card, split or whole.', href: '/for/cafes' },
    { key: 'qr', title: 'QR ordering', panel: 'qr', problem: 'Staff run back and forth taking orders, and half of them come out wrong.', solution: 'Guests scan the table QR and order from their own phone. No app, nothing lost in translation.', href: '/features/qr-ordering' },
    { key: 'kds', title: 'Kitchen display', panel: 'kds', problem: 'Paper KOTs pile up, get lost, and nobody knows what’s pending.', solution: 'Orders fire straight to a kitchen screen, sequenced by station. No paper, no shouting.', href: '/features/kitchen-display' },
    { key: 'inventory', title: 'Live inventory', panel: 'inventory', problem: 'Dishes keep selling after the stock behind them has run out.', solution: 'Stock deducts with every order and a dish auto-86s the moment its ingredients hit zero.', href: '/features/inventory' },
    { key: 'ai', title: 'AI insights', panel: 'ai', problem: 'You only find out what went wrong when you read the report next morning.', solution: 'Ask your restaurant anything — today’s sales, dead hours, what to prep — and get an answer now.', href: '/features/ai-engine' },
    { key: 'voice', title: 'Voice ordering', panel: 'voice', comingSoon: true, problem: 'Hands full at the counter, and every order still needs taps on a screen.', solution: 'Just say it — “Chotu, do chai ek vada pav” — and the order punches itself. Coming soon.', href: '/features/ai-engine' },
  ],
  howItWorks: {
    title: 'Switching is the easy part',
    steps: [
      { title: 'We set you up in a day', desc: 'Menu, QR codes, printers, staff logins — our team does it with you.' },
      { title: 'Staff learns it in an hour', desc: 'If they can use WhatsApp, they can use RestroBomb.' },
      { title: 'Run it your way', desc: 'Voice, touch, or QR — every order lands in one system, one report.' },
    ],
  },
  fork: {
    title: 'Built different for cafes and dine-ins',
    cafes: {
      title: 'I run a cafe / QSR / tea shop',
      pains: ['Queue billing is slow at rush hour', 'No idea what today actually made', 'Customers never come back'],
      href: '/for/cafes',
    },
    restaurants: {
      title: 'I run a dine-in restaurant',
      pains: ['Wrong orders reach the kitchen', 'Waiters run back and forth all night', 'Dishes sell after the stock is gone'],
      href: '/for/restaurants',
    },
  },
  /* Prices here are the ones in the product's own config/plans.js: the POS
     floor is ₹999/mo (Cafe and QSR Starter) and the entry tier is the ₹1,500
     a year Marketing Kit. This file used to say ₹649/month, which undercut
     the real floor by 35% and disagreed with data/pricing.js and
     /vs/petpooja, both of which already said ₹999. */
  pricingAnchor: {
    line: 'Marketing Kit at ₹1,500 a year. The whole system from ₹999 a month.',
    note: 'Exact quote on your demo call. No games.',
  },
  plans: [
    {
      key: 'starter', name: 'Starter', priceLine: 'from ₹999/mo',
      story: 'Get billing, QR menu and a Google-review booster — everything a counter needs to go digital.',
      bullets: ['Fast counter billing', 'QR menu + scan-to-order', 'WhatsApp e-bills', 'Google review nudges', 'Daily report on your phone'],
      cta: 'Book a demo', highlight: false,
    },
    {
      key: 'growth', name: 'Growth', priceLine: 'from ₹2,499/mo', badge: 'Most popular',
      story: 'The full OS: QR ordering, kitchen display, live inventory and AI insights.',
      bullets: ['Everything in Starter', 'Kitchen Display (KDS)', 'Inventory that auto-86s dishes', 'AI insights — ask your restaurant anything', 'Offers, repeat-customer marketing', 'Full analytics'],
      cta: 'Book a demo', highlight: true,
    },
    {
      key: 'enterprise', name: 'Enterprise', priceLine: 'Custom',
      story: 'Multi-branch, master reports, central menu — for 2 to 50 outlets.',
      bullets: ['Everything in Growth', 'Multi-branch dashboard', 'Master cash-register reports', 'Central menu control', 'Priority support'],
      cta: 'Book a demo', highlight: false,
    },
  ],
  finale: {
    title: 'Book a 15-minute demo.',
    sub: 'We’ll take an order by voice while you watch.',
  },
  demoForm: {
    outletTypes: [
      { value: 'cafe', label: 'Cafe / tea shop' },
      { value: 'qsr', label: 'QSR / counter service' },
      { value: 'restro', label: 'Dine-in restaurant' },
      { value: 'cloud_kitchen', label: 'Cloud kitchen' },
      { value: 'other', label: 'Something else' },
    ],
    softwareOptions: [
      { value: 'none', label: 'Pen & paper / none' },
      { value: 'petpooja', label: 'Petpooja' },
      { value: 'posist', label: 'POSist' },
      { value: 'dotpe', label: 'DotPe' },
      { value: 'other', label: 'Other' },
    ],
  },
};
