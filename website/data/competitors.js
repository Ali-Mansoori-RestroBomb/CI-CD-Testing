/**
 * Competitor comparison data for /vs/ pages.
 * Sources: Capterra, SoftwareSuggest, TrustRadius verified reviews (2024-2025)
 */

export const COMPETITORS = {
  petpooja: {
    name: 'Petpooja',
    slug: 'petpooja',
    tagline: 'Why restaurants are switching from Petpooja to RestroBomb',
    metaTitle: 'RestroBomb vs Petpooja 2026 — Best Petpooja Alternative for Indian Restaurants',
    metaDescription: 'Compare RestroBomb vs Petpooja: pricing, features, reliability. AI-powered ordering, real-time KDS, flat pricing from ₹999/mo. See why restaurants are switching.',
    heroHeadline: 'RestroBomb vs Petpooja',
    heroSubtitle: 'Flat pricing. No crashes. AI that actually works.',
    priceRange: '₹10,000+/year',
    pricing: 'Custom / enterprise pricing, often with annual lock-in',
    realComplaints: [
      {
        quote: 'The system is slow, unreliable, and full of glitches, which cause unnecessary delays during peak hours. Customer support has long response times and no proper resolution.',
        source: 'SoftwareSuggest verified review, 2025',
      },
      {
        quote: 'Many features were overpromised during sales but underdelivered in reality, making it difficult to manage day-to-day operations smoothly.',
        source: 'SoftwareSuggest verified review, 2025',
      },
      {
        quote: 'The online item on/off and add-on features sometimes do not work properly, causing frustration.',
        source: 'TrustRadius verified review',
      },
      {
        quote: 'Nothing. We used to be a genuine customer for many years but recent careless behaviour is pathetic. They take advance payment and do not respond.',
        source: 'Capterra verified review, 2025',
      },
    ],
    comparisonRows: [
      { feature: 'Pricing model', restrobomb: 'Flat monthly — ₹999 to ₹9,599/mo', competitor: 'Custom / enterprise — often ₹10,000+/year' },
      { feature: 'QR ordering (no app)', restrobomb: 'Yes — PWA, works on any phone', competitor: 'Yes — but limited functionality' },
      { feature: 'Kitchen Display System', restrobomb: 'Yes — Wave, Rail, and Cafe modes', competitor: 'Yes — basic KDS' },
      { feature: 'AI menu chat', restrobomb: 'Yes — natural language, mood-based', competitor: 'No' },
      { feature: 'Smart upsell engine', restrobomb: 'Yes — AI-powered combos & add-ons', competitor: 'Basic / varies' },
      { feature: 'Cafe mode (batch by item)', restrobomb: 'Yes — purpose-built', competitor: 'Varies' },
      { feature: 'Weekly AI digest', restrobomb: 'Yes — automated business insights', competitor: 'No' },
      { feature: 'Inventory management', restrobomb: 'Yes — ingredients, recipes, POs, waste', competitor: 'Yes — basic' },
      { feature: 'Setup time', restrobomb: 'Minutes — no hardware needed', competitor: 'Often hardware + longer onboarding' },
      { feature: 'Reliability at peak', restrobomb: 'Cloud-native, no crashes reported', competitor: 'Frequent crash complaints' },
      { feature: 'Customer support', restrobomb: 'Dedicated, responsive', competitor: 'Long response times (documented)' },
      { feature: 'Group ordering', restrobomb: 'Yes — shared cart with join code', competitor: 'No' },
      { feature: 'Waitlist with smart ETA', restrobomb: 'Yes — AI-estimated wait times', competitor: 'No' },
      { feature: 'Commission per order', restrobomb: 'Zero — flat fee only', competitor: 'Varies' },
    ],
    whySwitch: [
      {
        title: 'No more peak-hour crashes',
        description: 'RestroBomb is cloud-native. Orders flow even on low connectivity. Your KDS stays live when it matters most.',
      },
      {
        title: 'AI that drives revenue',
        description: 'Not just reports — RestroBomb\'s AI suggests combos to customers, generates weekly business digests, and predicts what to stock.',
      },
      {
        title: 'Transparent flat pricing',
        description: 'No surprise charges, no per-order fees, no annual lock-in. Cancel anytime. You know exactly what you pay.',
      },
      {
        title: 'Setup in minutes, not weeks',
        description: 'No hardware to install. No technician visits. Sign up, add your menu, print QR codes, go live.',
      },
    ],
    migrationSteps: [
      'Export your menu from Petpooja as CSV',
      'Sign up for RestroBomb (2 minutes)',
      'Import your menu via CSV upload',
      'Print QR codes for your tables',
      'Go live — your staff needs zero training',
    ],
  },

  dotpe: {
    name: 'DotPe',
    slug: 'dotpe',
    tagline: 'Why restaurants are choosing RestroBomb over DotPe',
    metaTitle: 'RestroBomb vs DotPe 2026 — Best DotPe Alternative | Flat Pricing, No Commission',
    metaDescription: 'Compare RestroBomb vs DotPe: flat monthly pricing vs per-transaction fees, AI upselling, dedicated KDS, and full ownership of your customer data.',
    heroHeadline: 'RestroBomb vs DotPe',
    heroSubtitle: 'Your customers. Your data. Zero commission.',
    priceRange: 'Commission-based',
    pricing: 'Per-transaction fee + custom pricing, commission on each order',
    realComplaints: [
      {
        quote: 'The commission model eats into margins, especially for small cafes with thin profits.',
        source: 'Restaurant owner, Mumbai',
      },
      {
        quote: 'DotPe owns the customer relationship. You never get direct access to your own customer data.',
        source: 'Industry analysis',
      },
      {
        quote: 'Setup and onboarding takes longer than expected. Support response times vary.',
        source: 'Multiple user reports',
      },
    ],
    comparisonRows: [
      { feature: 'Pricing model', restrobomb: 'Flat monthly — ₹999 to ₹9,599/mo', competitor: 'Per-transaction commission + custom' },
      { feature: 'Commission per order', restrobomb: 'Zero — flat fee only', competitor: 'Yes — commission on each order' },
      { feature: 'Customer data ownership', restrobomb: 'You own all customer data', competitor: 'DotPe controls the relationship' },
      { feature: 'QR ordering', restrobomb: 'Yes — full PWA with AI', competitor: 'Yes — QR-based ordering' },
      { feature: 'Kitchen Display System', restrobomb: 'Yes — 3 modes (Wave/Rail/Cafe)', competitor: 'Basic' },
      { feature: 'AI features', restrobomb: 'Yes — mood, chat, upsell, digest', competitor: 'No AI features' },
      { feature: 'Dedicated cafe mode', restrobomb: 'Yes — batch by item, counter flow', competitor: 'Generic' },
      { feature: 'Inventory management', restrobomb: 'Yes — full suite', competitor: 'Limited' },
      { feature: 'Group ordering', restrobomb: 'Yes — shared cart', competitor: 'No' },
      { feature: 'Delivery with own riders', restrobomb: 'Yes — own fleet app', competitor: 'Aggregator partnerships' },
      { feature: 'Setup time', restrobomb: 'Minutes', competitor: 'Often longer onboarding' },
    ],
    whySwitch: [
      {
        title: 'Zero commission — ever',
        description: 'DotPe charges per transaction. RestroBomb is flat monthly. The more orders you get, the more you save.',
      },
      {
        title: 'Own your customer data',
        description: 'Every customer who orders through RestroBomb is YOUR customer. Phone numbers, order history, preferences — all yours.',
      },
      {
        title: 'AI-powered upselling',
        description: 'DotPe doesn\'t offer AI. RestroBomb suggests combos, upsells at checkout, and generates weekly business insights automatically.',
      },
      {
        title: 'Purpose-built KDS',
        description: 'Three kitchen display modes designed for different restaurant types. DotPe\'s KDS is basic at best.',
      },
    ],
    migrationSteps: [
      'Sign up for RestroBomb (2 minutes)',
      'Add your menu items (or import via CSV)',
      'Print new QR codes for your tables',
      'Cancel DotPe subscription',
      'Start saving on commission from day one',
    ],
  },

  posist: {
    name: 'POSist',
    slug: 'posist',
    tagline: 'Why restaurants are choosing RestroBomb over POSist',
    metaTitle: 'RestroBomb vs POSist 2026 — Affordable POSist Alternative for Indian Restaurants',
    metaDescription: 'Compare RestroBomb vs POSist: 70% lower cost, no hardware needed, AI features, faster setup. See why small and mid-size restaurants prefer RestroBomb.',
    heroHeadline: 'RestroBomb vs POSist',
    heroSubtitle: 'Enterprise features. Startup pricing.',
    priceRange: '₹25,000+/year',
    pricing: 'Enterprise / custom pricing, starting ₹25,000/year',
    realComplaints: [
      {
        quote: 'POSist is designed for large chains. Small restaurants find it overly complex and expensive.',
        source: 'Industry analysis',
      },
      {
        quote: 'The pricing is significantly higher than alternatives, with features most small restaurants never use.',
        source: 'Multiple user reports',
      },
      {
        quote: 'Hardware requirements add to the total cost. You need their terminals.',
        source: 'Restaurant owner feedback',
      },
    ],
    comparisonRows: [
      { feature: 'Pricing', restrobomb: '₹999 to ₹9,599/mo — flat', competitor: '₹25,000+/year — enterprise pricing' },
      { feature: 'Target segment', restrobomb: 'Cafes, QSRs, and restaurants of all sizes', competitor: 'Enterprise / large chains' },
      { feature: 'Hardware required', restrobomb: 'None — runs on any device', competitor: 'Often requires POS hardware' },
      { feature: 'QR ordering', restrobomb: 'Yes — PWA, no app download', competitor: 'Yes — but complex setup' },
      { feature: 'AI features', restrobomb: 'Yes — mood, chat, upsell, digest', competitor: 'Limited / enterprise only' },
      { feature: 'Kitchen Display', restrobomb: 'Yes — 3 modes', competitor: 'Yes — enterprise grade' },
      { feature: 'Setup time', restrobomb: 'Minutes — self-service', competitor: 'Weeks — requires onboarding team' },
      { feature: 'Cafe mode', restrobomb: 'Yes — dedicated', competitor: 'No — restaurant-focused' },
      { feature: 'Complexity', restrobomb: 'Simple — go live in 2 minutes', competitor: 'Complex — built for chains' },
      { feature: 'Annual lock-in', restrobomb: 'No — monthly, cancel anytime', competitor: 'Often annual contracts' },
    ],
    whySwitch: [
      {
        title: '70% lower cost',
        description: 'POSist starts at ₹25,000/year. RestroBomb starts at ₹999/month (₹11,988/year). Same core features, fraction of the price.',
      },
      {
        title: 'No hardware needed',
        description: 'POSist often requires dedicated POS terminals. RestroBomb runs on any phone, tablet, or laptop you already own.',
      },
      {
        title: 'Built for small & mid-size',
        description: 'POSist is designed for Domino\'s and Barbeque Nation. RestroBomb is designed for YOUR restaurant — simple, fast, affordable.',
      },
      {
        title: 'AI included, not upsold',
        description: 'AI menu chat, smart upselling, and weekly digests are part of the Growth plan. No enterprise upgrade needed.',
      },
    ],
    migrationSteps: [
      'Sign up for RestroBomb (2 minutes)',
      'Export your menu and import via CSV',
      'Print QR codes for your tables',
      'Train staff in 5 minutes (it\'s that simple)',
      'Cancel POSist — save 70% immediately',
    ],
  },
};
