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
    title: 'Punched, priced and in the register before the next guest reaches the counter.',
    sub: 'These are real screens from the running product — every pixel captured, none of it drawn.',
    note: 'Demo data',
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
  pricingAnchor: {
    line: 'Plans from ₹649/month — less than a day of chai sales.',
    note: 'Exact quote on your demo call. No games.',
  },
  plans: [
    {
      key: 'starter', name: 'Starter', priceLine: 'from ₹649/mo',
      story: 'Get billing, QR menu and a Google-review booster — everything a counter needs to go digital.',
      bullets: ['Fast counter billing', 'QR menu + scan-to-order', 'WhatsApp e-bills', 'Google review nudges', 'Daily report on your phone'],
      cta: 'Book a demo', highlight: false,
    },
    {
      key: 'growth', name: 'Growth', priceLine: 'from ₹1,999/mo', badge: 'Most popular',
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
