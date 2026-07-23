import stats from './stats.json';

/** All copy + config for the revamped pages. Edit copy here, not in components. */
export const SITE = {
  claim: 'India’s first restaurant POS you can talk to.',
  whatsapp: {
    number: '', // digits incl. country code, e.g. '919876543210'. Empty = WhatsApp buttons hidden.
    prefill: 'Hi RestroBomb! I want a demo for my outlet.',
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
    headline: 'India’s first restaurant POS you can talk to.',
    sub: 'Say it — order punched, KOT printed, kitchen fired. RestroBomb runs your whole restaurant: billing, QR ordering, kitchen screens, inventory and marketing. And now it listens.',
    command: 'Chotu, do chai aur ek vada pav — table 4',
    orderLines: [
      { name: 'Cutting Chai', qty: 2, price: 30 },
      { name: 'Vada Pav', qty: 1, price: 35 },
    ],
    ctaPrimary: 'Book a live demo',
    ctaSecondary: 'See how it works',
  },
  trustLine: 'Running live in Mumbai’s cafes and restaurants',
  osGrid: {
    title: 'Voice is just the beginning',
    sub: 'One system runs the whole operation — by voice, touch, or QR.',
    tiles: [
      { key: 'pos', title: 'Fast POS', desc: 'Counter billing with hotkeys. Punch an order in seconds, not taps.', href: '/for/cafes' },
      { key: 'qr', title: 'QR ordering', desc: 'Customers scan, order and track from their phone. No app installs.', href: '/features/qr-ordering' },
      { key: 'kds', title: 'Kitchen display', desc: 'Orders fire straight to a kitchen screen. No paper, no shouting.', href: '/features/kitchen-display' },
      { key: 'inventory', title: 'Live inventory', desc: 'Stock deducts per order. A dish that runs out turns itself off.', href: '/features/inventory' },
      { key: 'ai', title: 'AI insights', desc: 'Ask your restaurant anything — sales, dead hours, what to prep.', href: '/features/ai-engine' },
      { key: 'whatsapp', title: 'WhatsApp bills & marketing', desc: 'E-bills on WhatsApp, Google review nudges, repeat-customer offers.', href: '/features/analytics' },
    ],
  },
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
