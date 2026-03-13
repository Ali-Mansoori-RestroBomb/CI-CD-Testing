/**
 * Feature deep-dive page content for /features/[slug] pages.
 * Each feature targets specific SEO keywords.
 */

export const FEATURE_PAGES = {
  'qr-ordering': {
    slug: 'qr-ordering',
    title: 'QR Code Ordering System for Restaurants',
    metaTitle: 'QR Code Ordering System for Restaurants India — No App Download | RestroBomb',
    metaDescription: 'Let customers scan a QR code and order from their phone. No app download needed. Orders go straight to the kitchen. Setup in 2 minutes. Plans from ₹999/mo.',
    heroHeadline: 'QR Scan-to-Order',
    heroTagline: 'No app. No wait. No wrong orders.',
    description: 'RestroBomb is a QR code ordering system that lets your customers scan a code on their table, browse your digital menu, and place orders directly from their phone — no app download required. Orders appear instantly on your Kitchen Display System, eliminating miscommunication and reducing wait times by up to 70%.',
    keyBenefits: [
      { title: 'No App Download', description: 'Works as a Progressive Web App (PWA) in any smartphone browser. Customers scan and order in seconds.' },
      { title: 'Zero Wrong Orders', description: 'Customers select exactly what they want — variants, modifiers, special instructions. No mishearing, no miscommunication.' },
      { title: 'Direct to Kitchen', description: 'Orders bypass the waiter entirely and appear on your KDS in real-time. Kitchen starts preparing instantly.' },
      { title: 'Higher Average Order Value', description: 'AI suggests combos and add-ons at the right moment. Restaurants see 15-30% higher AOV with smart upselling.' },
    ],
    howItWorks: [
      { step: 1, title: 'Print QR Codes', description: 'Generate unique QR codes for each table from your dashboard. Print and place on tables.' },
      { step: 2, title: 'Customer Scans', description: 'Customer scans the QR code with their phone camera. The menu opens instantly in their browser.' },
      { step: 3, title: 'Browse & Order', description: 'Customer browses the menu, selects items with variants and modifiers, and places the order.' },
      { step: 4, title: 'Kitchen Gets It', description: 'Order appears on your Kitchen Display System in real-time. No waiter relay needed.' },
    ],
    relatedFeatures: ['Group ordering with shared cart', 'Delivery ordering', 'Counter mode for takeaway', 'Room service for hotels'],
    availableOn: ['All plans'],
    faqs: [
      { q: 'What if a customer doesn\'t have a smartphone?', a: 'Staff can take their order manually using the Take Order feature on the dashboard. The system supports both QR ordering and manual POS entry.' },
      { q: 'Can customers pay online after scanning?', a: 'Yes. RestroBomb integrates with Razorpay for UPI, card, and net banking payments. Customers can also choose to pay cash. Online payments are available on Growth plans.' },
      { q: 'Does it work without internet?', a: 'Customers need internet to scan and order. The kitchen display continues showing existing orders during brief outages and syncs when connectivity returns.' },
    ],
  },

  'kitchen-display': {
    slug: 'kitchen-display',
    title: 'Kitchen Display System (KDS) for Indian Restaurants',
    metaTitle: 'Kitchen Display System India — Wave, Rail & Cafe Modes | RestroBomb KDS',
    metaDescription: 'Digital Kitchen Display System with 3 modes: Wave (course-based), Rail (station routing), Cafe (batch by item). Replace paper KOT. Real-time order tracking.',
    heroHeadline: 'Kitchen Display System',
    heroTagline: 'Three modes. Every kitchen type. Zero paper KOTs.',
    description: 'RestroBomb\'s Kitchen Display System (KDS) replaces paper KOTs with a real-time digital display that shows orders as they come in. Choose from three purpose-built modes: Wave mode for course-based cooking, Rail mode for station-based routing, and Cafe mode for batch-by-item preparation. Orders appear instantly when customers place them via QR code.',
    keyBenefits: [
      { title: 'Wave Mode', description: 'Course-based cooking: starters first, then mains, then desserts. Each wave is tracked and timed. Perfect for full-service restaurants.' },
      { title: 'Rail Mode', description: 'Station-based routing: send items to the right station — grill, cold prep, bar. Each station sees only their items.' },
      { title: 'Cafe Mode', description: 'Batch by item: "3 Cappuccinos needed." Mark done by count. Designed specifically for cafes and QSRs.' },
      { title: 'Real-Time Updates', description: 'Orders appear instantly. Status updates flow back to customers. They see: Received → Preparing → Ready → Served.' },
    ],
    howItWorks: [
      { step: 1, title: 'Order Placed', description: 'Customer places order via QR code. It appears on the KDS screen in the kitchen immediately.' },
      { step: 2, title: 'Kitchen Prepares', description: 'Chef sees all order details — items, variants, modifiers, special instructions. Taps to start preparing.' },
      { step: 3, title: 'Mark Ready', description: 'When items are done, kitchen staff marks them ready. Customer gets a push notification.' },
      { step: 4, title: 'Serve', description: 'Waiter sees which tables are ready. Serves the food. Session complete.' },
    ],
    relatedFeatures: ['Thermal receipt printing', 'Adaptive ETA learning', 'Customer course tracking', 'Kitchen Narrator (AI on KDS)'],
    availableOn: ['All plans — Wave & Cafe modes on Growth+'],
    faqs: [
      { q: 'What device do I need for the KDS?', a: 'Any tablet, laptop, or monitor with a browser. No special hardware required. Most restaurants use an Android tablet mounted in the kitchen.' },
      { q: 'Can different kitchen stations see different items?', a: 'Yes. Rail mode routes items to specific stations. Your grill station only sees grill items, the bar only sees drinks.' },
      { q: 'Does it support thermal receipt printing?', a: 'Yes. RestroBomb can auto-print order slips on network or USB thermal printers alongside the digital KDS display.' },
    ],
  },

  'ai-engine': {
    slug: 'ai-engine',
    title: 'AI-Powered Restaurant Features — Mood Engine, Upsell & Menu Chat',
    metaTitle: 'AI Restaurant Features India — Smart Upsell, Menu Chat, Business Digest | RestroBomb',
    metaDescription: 'AI-powered restaurant management: mood-based menu suggestions, smart upselling at checkout, natural language menu chat, weekly business digests. Growth plans.',
    heroHeadline: 'AI Engine',
    heroTagline: 'Your smartest employee. Never takes a day off.',
    description: 'RestroBomb uses AI (powered by Claude) to help restaurants increase revenue and improve operations. The AI engine includes mood-based menu suggestions, smart upselling at checkout, natural language menu chat for customers, and automated weekly business digests — all without any manual effort from your staff.',
    keyBenefits: [
      { title: 'Mood-Based Suggestions', description: '6 mood options (celebratory, comfort food, healthy, adventurous, light & easy, quick bite). AI picks 3-4 dishes from YOUR menu that match the customer\'s mood.' },
      { title: 'Smart Upselling', description: 'AI analyzes ordering patterns and suggests combos and add-ons at checkout. "People who ordered this also added..." Restaurants see 15-30% higher average order value.' },
      { title: 'Menu Chat', description: 'Customers can ask natural language questions: "What\'s good for someone who doesn\'t eat spicy?" or "Suggest something under ₹300." AI responds with personalized recommendations from your menu.' },
      { title: 'Weekly AI Digest', description: 'Every Monday, get an automated email with: top-selling dishes, low performers, revenue trends, customer insights, and AI recommendations for menu changes.' },
    ],
    howItWorks: [
      { step: 1, title: 'Customer Opens Menu', description: 'After scanning the QR code, the customer sees a cinematic onboarding: "Who\'s dining?" → mood selection → AI suggestions.' },
      { step: 2, title: 'AI Suggests Dishes', description: 'Based on the selected mood, AI picks 3-4 dishes from your menu. Customers can also chat with the AI waiter for recommendations.' },
      { step: 3, title: 'Smart Upsell at Checkout', description: 'When the customer is about to order, AI suggests relevant combos and add-ons based on what\'s in their cart.' },
      { step: 4, title: 'Owner Gets Insights', description: 'Weekly digest email with revenue analysis, dish performance, and AI-generated recommendations for your business.' },
    ],
    relatedFeatures: ['Kitchen Narrator (Claude on KDS)', 'Menu Intelligence Dashboard', 'Smart Purchase Suggestions', '"Your Usual?" customer memory'],
    availableOn: ['Growth, Pro, Enterprise plans'],
    faqs: [
      { q: 'Does AI replace my staff?', a: 'No. AI handles suggestions and data analysis. Your staff focuses on what matters — service, hospitality, and the human touch that AI can never replace.' },
      { q: 'How accurate are the AI suggestions?', a: 'The AI learns from your menu and ordering patterns. Suggestions are cached for 24 hours and refresh automatically. A fallback recommendation engine works if the AI is unavailable.' },
      { q: 'Is there a limit on AI usage?', a: 'Each plan has a generous daily budget for AI calls. For most restaurants, the default limit is never reached. Enterprise plans have unlimited AI usage.' },
    ],
  },

  'inventory': {
    slug: 'inventory',
    title: 'Restaurant Inventory Management Software',
    metaTitle: 'Restaurant Inventory Management Software India — Ingredients, Recipes, POs | RestroBomb',
    metaDescription: 'Track ingredients, manage recipes with costing, create purchase orders, log waste. Reduce food costs by 15%. Restaurant inventory management from ₹2,499/mo.',
    heroHeadline: 'Inventory Management',
    heroTagline: 'From supplier to plate, tracked.',
    description: 'RestroBomb\'s inventory management system tracks every ingredient from purchase to plate. Link ingredients to recipes, calculate per-dish costs, manage suppliers and purchase orders, and log waste — all in one place. Cloud-based inventory management systems reduce food waste by up to 15%, directly improving your bottom line.',
    keyBenefits: [
      { title: 'Ingredient Tracking', description: 'Track current stock levels, set reorder alerts, manage units and categories. Know exactly what you have at any time.' },
      { title: 'Recipe Costing', description: 'Link ingredients to menu items. Calculate exact recipe cost and profit margin per dish. Know which dishes make money.' },
      { title: 'Purchase Orders', description: 'Create POs for suppliers, track receipt and status. Stock levels update automatically when you receive inventory.' },
      { title: 'Waste Logging', description: 'Log spoilage and waste with cost attribution. Identify patterns and reduce food waste over time.' },
    ],
    howItWorks: [
      { step: 1, title: 'Add Ingredients', description: 'Enter your ingredients with current stock, unit price, and reorder level.' },
      { step: 2, title: 'Create Recipes', description: 'Link ingredients to menu items. The system calculates recipe cost automatically.' },
      { step: 3, title: 'Manage Suppliers', description: 'Add your suppliers with contact info and pricing. Create purchase orders when stock is low.' },
      { step: 4, title: 'Track & Optimize', description: 'Dashboard shows stock levels, cost trends, waste patterns, and profitability per dish.' },
    ],
    relatedFeatures: ['Per-dish profitability analytics', 'Menu Engineering Matrix', 'Smart Purchase Suggestions (AI)', 'Shift Reports / Z-Reports'],
    availableOn: ['Growth, Pro, Enterprise plans'],
    faqs: [
      { q: 'Does inventory auto-deduct when an order is placed?', a: 'When recipes are configured, ingredient quantities are tracked against orders. This helps you see consumption patterns and forecast restocking needs.' },
      { q: 'Can I manage multiple suppliers per ingredient?', a: 'Yes. Each ingredient can have multiple suppliers with different pricing. You can compare costs when creating purchase orders.' },
      { q: 'What does the profitability analysis show?', a: 'For each menu item, you see: recipe cost, selling price, margin percentage, and classification on the Menu Engineering Matrix (Star, Plow Horse, Puzzle, Dog). This is a Pro plan feature.' },
    ],
  },

  'analytics': {
    slug: 'analytics',
    title: 'Restaurant Analytics & Business Intelligence Dashboard',
    metaTitle: 'Restaurant Analytics Dashboard India — Revenue, Dishes, Customers | RestroBomb',
    metaDescription: 'Real-time restaurant analytics: revenue trends, dish performance, customer segments, upsell ROI, menu engineering matrix. Data-driven decisions from ₹2,499/mo.',
    heroHeadline: 'Analytics Dashboard',
    heroTagline: 'Know what\'s selling before it runs out.',
    description: 'RestroBomb\'s analytics dashboard gives restaurant owners real-time visibility into their business. Track revenue trends, identify top and bottom-performing dishes, segment customers by behavior, measure upsell success, and use the Menu Engineering Matrix to optimize your menu. Stop guessing — start knowing.',
    keyBenefits: [
      { title: 'Revenue Trends', description: 'Daily, weekly, and monthly revenue with order counts. Compare periods. Spot patterns and plan for peak times.' },
      { title: 'Dish Performance', description: 'Top 10 sellers by orders and revenue. Bottom performers. Which items to promote, which to rethink.' },
      { title: 'Customer Segments', description: 'Segment customers by order frequency, recency, and value. Identify your high-value regulars and re-engage lapsed customers.' },
      { title: 'Menu Engineering Matrix', description: 'Classify every dish as a Star (high profit, high popularity), Plow Horse (low profit, high popularity), Puzzle (high profit, low popularity), or Dog (low both). Pro plan feature.' },
    ],
    howItWorks: [
      { step: 1, title: 'Orders Flow In', description: 'Every order placed through QR code or manual entry is automatically tracked with full details.' },
      { step: 2, title: 'Dashboard Updates', description: 'Real-time dashboard shows today\'s revenue, active orders, table occupancy, and trending items.' },
      { step: 3, title: 'Analyze Trends', description: 'Drill into date ranges, compare periods, see which dishes drive revenue, which customers return.' },
      { step: 4, title: 'AI Recommends', description: 'Weekly AI digest summarizes everything and recommends actions: what to promote, what to drop, what to restock.' },
    ],
    relatedFeatures: ['Upsell ROI tracking', 'Shift Reports / Z-Reports', 'Customer purchase history', 'Size variant breakdown'],
    availableOn: ['Growth, Pro, Enterprise plans (Menu Matrix on Pro+)'],
    faqs: [
      { q: 'Can I see analytics on my phone?', a: 'Yes. The entire dashboard is responsive and works on any phone or tablet browser. Check your numbers anytime, anywhere.' },
      { q: 'What\'s the Menu Engineering Matrix?', a: 'It classifies each dish into 4 categories based on profitability and popularity: Stars (keep and promote), Plow Horses (reduce cost), Puzzles (increase visibility), Dogs (consider removing). Available on Pro plans.' },
      { q: 'How far back does data go?', a: 'All historical data is stored from the day you start using RestroBomb. There is no data retention limit.' },
    ],
  },
};
