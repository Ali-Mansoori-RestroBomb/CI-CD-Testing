export const FAQ_CATEGORIES = [
  {
    id: 'general',
    title: 'General',
    questions: [
      {
        q: 'What is QR code ordering for restaurants?',
        a: 'QR code ordering lets your customers scan a code on their table, view the digital menu on their phone, and place orders directly — no app download needed. The order goes straight to your kitchen display in real-time, eliminating miscommunication and reducing wait times. RestroBomb provides this as a Progressive Web App (PWA) that works on any smartphone browser.',
      },
      {
        q: 'Do my customers need to download an app?',
        a: "No. RestroBomb uses a Progressive Web App (PWA) that opens directly in the customer's browser when they scan the QR code. There is no app store download required. Customers can optionally add it to their home screen for a native app-like experience, but it's not necessary to order.",
      },
      {
        q: 'How long does it take to set up RestroBomb?',
        a: "Most restaurants go live in under 2 minutes. You sign up, add your menu items, print QR codes for your tables, and you're ready. There's no hardware to install — RestroBomb runs on any device with a browser. Our onboarding wizard guides you through every step.",
      },
      {
        q: 'Can I use RestroBomb without a POS terminal?',
        a: "Yes. RestroBomb is a complete cloud-based system that runs on any phone, tablet, or laptop. You don't need any dedicated POS hardware. Your kitchen display, order management, and billing all work through the browser.",
      },
    ],
  },
  {
    id: 'pricing',
    title: 'Pricing & Plans',
    questions: [
      {
        q: 'How much does restaurant management software cost in India?',
        a: "Restaurant management software in India typically ranges from \u20B9699 to \u20B925,000+ per month. RestroBomb starts at \u20B9999/month for cafes and \u20B91,799/month for restaurants, with no per-order commissions, no hidden fees, and no annual lock-in. Most competitors like Petpooja charge \u20B910,000+ per year, while POSist starts at \u20B925,000/year.",
      },
      {
        q: 'Does RestroBomb work for cafes?',
        a: 'Yes. RestroBomb has a dedicated Cafe Mode with features built specifically for QSRs and cafes: counter ordering, batch-by-item KDS ("3 Cappuccinos needed"), combo deals, size nudge for upselling variants, and shift reports. Cafe plans start at \u20B9999/month.',
      },
      {
        q: 'Is there a free trial?',
        a: 'Yes. Every plan comes with a free trial period so you can test all features with your actual menu before committing. No credit card required to start.',
      },
    ],
  },
  {
    id: 'comparison',
    title: 'Switching & Comparison',
    questions: [
      {
        q: 'How is RestroBomb different from Petpooja?',
        a: "RestroBomb is built for modern, QR-first ordering with AI features that Petpooja doesn't offer — mood-based menu suggestions, AI upselling, and weekly business digests. RestroBomb is cloud-native (no hardware needed), starts at \u20B9999/month with flat pricing (no per-order fees), and sets up in minutes, not weeks. Petpooja users frequently report system crashes during peak hours and slow customer support.",
      },
      {
        q: 'Can I switch from Petpooja or DotPe to RestroBomb?',
        a: 'Yes. RestroBomb supports CSV import for your menu items, so you can migrate your entire menu in minutes. We also provide step-by-step migration guides for Petpooja, POSist, DotPe, and even Excel/Google Sheets. Your customer data and order history start fresh on day one.',
      },
    ],
  },
  {
    id: 'technical',
    title: 'Technical',
    questions: [
      {
        q: 'What happens if the internet goes down?',
        a: "RestroBomb's kitchen display continues to show existing orders even during brief connectivity issues. Once the connection is restored, all data syncs automatically. For areas with unreliable internet, we recommend a backup mobile hotspot. The system is designed to be resilient — orders are queued and synced.",
      },
      {
        q: 'Does RestroBomb support online payments?',
        a: 'Yes. RestroBomb integrates with Razorpay for online payments. Customers can pay via UPI, credit/debit cards, or net banking directly from their phone. You can also accept cash payments — the system supports both. Online payments are available on Growth plans and above.',
      },
      {
        q: 'Can multiple staff members use RestroBomb simultaneously?',
        a: 'Yes. RestroBomb supports role-based access with 6+ staff roles: owner, manager, supervisor, kitchen, cashier, and captain. Each role sees only what they need. The kitchen staff sees orders on the KDS, cashiers handle billing, and owners see analytics — all in real-time.',
      },
    ],
  },
  {
    id: 'features',
    title: 'Features',
    questions: [
      {
        q: 'What AI features does RestroBomb offer?',
        a: 'RestroBomb uses AI (powered by Claude) for: mood-based menu suggestions (6 moods like celebratory, comfort food, healthy), smart upselling at checkout (AI suggests combos and add-ons), natural language menu chat (customers ask "what\'s good for someone who doesn\'t eat spicy?"), and weekly AI business digests with revenue insights, top dishes, and recommendations. AI features are available on Growth plans.',
      },
      {
        q: 'How does the Kitchen Display System (KDS) work?',
        a: 'When a customer places an order via QR code, it appears instantly on your Kitchen Display System — a screen in the kitchen running RestroBomb. The KDS supports 3 modes: Wave mode (course-based cooking — starters first, then mains), Rail mode (station-based routing — grill, cold, bar), and Cafe mode (batch by item — "3 Cappuccinos needed"). Kitchen staff mark items done with one tap.',
      },
      {
        q: 'Does RestroBomb support delivery orders?',
        a: 'Yes. RestroBomb includes a delivery system with its own rider app (Fleet PWA). Customers order through the PWA, you assign a rider, and they track delivery status in real-time. Zero commission — you use your own delivery staff. Delivery is available on Growth plans and above.',
      },
    ],
  },
];

// Flat list for homepage (top 8)
export const HOME_FAQS = FAQ_CATEGORIES.flatMap(c => c.questions).slice(0, 8);
