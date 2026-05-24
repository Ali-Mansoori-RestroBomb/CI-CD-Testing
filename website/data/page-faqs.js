export const PAGE_FAQS = {
  "/": [
    {
      question: "What is RestroBomb?",
      answer:
        "RestroBomb is an Indian restaurant management platform that combines QR scan-to-order, a real-time kitchen display system (KDS), inventory, and an AI ‘Brain’ for daily insights. Café plans start at ₹999/month with no app install required for your customers.",
    },
    {
      question: "How is RestroBomb different from Petpooja, DotPe, or POSist?",
      answer:
        "RestroBomb is cloud-native (no crashes during peak service), includes AI mood and inventory suggestions in the base plan, and uses a customer PWA so diners don’t need to install an app. Pricing starts at ₹999/month vs ₹10,000+/year for legacy POS systems.",
    },
    {
      question: "Do my customers need to download an app?",
      answer:
        "No. Customers scan a QR code on their table and the menu opens directly in their phone browser as a Progressive Web App. No install friction.",
    },
    {
      question: "How long does setup take?",
      answer:
        "Most cafés are live the same day. Sign up, upload your menu (CSV or photo), print your QR codes, and you’re taking digital orders within hours.",
    },
    {
      question: "What happens if my internet goes down?",
      answer:
        "Orders placed via QR menu queue locally and sync when connectivity returns. The kitchen display also continues working from cached orders for up to 30 minutes offline.",
    },
    {
      question: "Does it integrate with Swiggy and Zomato?",
      answer:
        "Yes — via the Dyno aggregator integration on Growth+ plans. Orders from Swiggy and Zomato flow into the same KDS as your dine-in orders, and item availability stays in sync across all channels.",
    },
    {
      question: "How much does it cost?",
      answer:
        "Café plans from ₹999/month, full-service restaurant plans from ₹1,799/month, cloud kitchen plans from ₹1,499/month. See the pricing page for a full feature comparison.",
    },
    {
      question: "Can I print bills and KOTs to thermal printers?",
      answer:
        "Yes. Bluetooth, USB, and LAN thermal printers are all supported via the print agent (Windows EXE or Android app). Browser fallback also works.",
    },
  ],
  "/pricing": [
    {
      question: "Are there any setup or onboarding fees?",
      answer: "No setup fees. Onboarding (menu upload, QR code design, staff training) is included free.",
    },
    {
      question: "Can I cancel anytime?",
      answer: "Yes. Month-to-month billing, no lock-in contracts. Cancel from the dashboard at any time.",
    },
    {
      question: "Do you offer annual discounts?",
      answer: "Yes — paying annually saves you ~17% (effectively 10 months for 12). Contact sales for enterprise (5+ branches) custom pricing.",
    },
    {
      question: "What payment methods do you accept?",
      answer:
        "UPI, all major credit/debit cards, net banking, and bank transfer. Indian GST invoices are issued automatically for every payment.",
    },
    {
      question: "What’s included in the free trial?",
      answer: "14-day full-feature trial on Growth tier, no credit card required. After 14 days you choose any plan or downgrade to a paid Starter tier.",
    },
  ],
  "/features/qr-ordering": [
    {
      question: "Do customers need to download an app to use QR ordering?",
      answer:
        "No. RestroBomb’s customer PWA opens instantly in the phone browser when a customer scans the table QR. No App Store or Play Store install required.",
    },
    {
      question: "How does the customer pay after ordering?",
      answer:
        "Customers can pay digitally (UPI, card, wallet) directly in the PWA, or settle the bill at the counter — your choice. Payment status is reflected on the dashboard in real time.",
    },
    {
      question: "Can I customize the QR menu look and feel?",
      answer:
        "Yes. Upload your logo, choose brand colors, set table-zone-specific pricing (e.g. AC vs non-AC), and add photos to every item. Templates available.",
    },
    {
      question: "How do I print the QR codes?",
      answer:
        "Generate and download print-ready QR codes from the dashboard. Each table gets its own unique QR linked to that table’s session.",
    },
  ],
  "/features/kitchen-display": [
    {
      question: "What is a Kitchen Display System (KDS)?",
      answer:
        "A KDS replaces paper KOTs with a digital screen showing all active orders, their stage (received/preparing/ready), and any special instructions. Reduces lost tickets, miscommunication, and ticket-spike clutter.",
    },
    {
      question: "Can I customize stations and routing?",
      answer:
        "Yes. Tag each menu item with a station (Tandoor, Curry, Beverages, etc.) and items auto-route to the relevant screen or print to a station-specific KOT printer.",
    },
    {
      question: "Does the KDS work without internet?",
      answer:
        "It continues showing orders from the local cache for up to 30 minutes if connectivity drops. New orders queue and sync when the connection returns.",
    },
    {
      question: "How many screens can I run?",
      answer:
        "Unlimited screens on Growth+ plans. Each can be filtered by station, course, or order type (dine-in / delivery / counter).",
    },
  ],
  "/features/ai-engine": [
    {
      question: "What does the AI Brain actually do?",
      answer:
        "It generates a daily pulse (revenue, top items, alerts), suggests dish-of-the-day based on stock and trends, flags inventory that will run out today, drafts replies to bad reviews, and predicts prep quantities for tomorrow.",
    },
    {
      question: "Is my data used to train AI models?",
      answer:
        "No. Your data stays in your private database and is only used to power your restaurant’s features. We do not share aggregated data with third-party model providers.",
    },
    {
      question: "Which AI model powers the Brain?",
      answer:
        "RestroBomb uses Anthropic Claude as its primary model. Each restaurant gets a daily budget cap to prevent runaway costs.",
    },
  ],
  "/features/inventory": [
    {
      question: "How does inventory tracking work?",
      answer:
        "Set up your recipe BOM (bill of materials) for each dish. Every order automatically decrements ingredient stock. You get alerts when ingredients fall below par level.",
    },
    {
      question: "Can I track suppliers and purchase orders?",
      answer:
        "Yes. Create suppliers, log purchase orders, receive stock with one click, and reconcile invoices. Full audit trail per ingredient.",
    },
    {
      question: "Does it handle GST-compliant invoicing?",
      answer:
        "Yes. RestroBomb generates GST-compliant invoices automatically with HSN codes, tax breakdowns, and your GSTIN.",
    },
  ],
  "/features/analytics": [
    {
      question: "What reports come out of the box?",
      answer:
        "Daily sales report, top items by revenue and quantity, payment-method breakdown, table-turnover by hour, channel mix (dine-in / delivery / aggregator), staff performance, and a 30-day revenue forecast.",
    },
    {
      question: "Can I export to Excel or Google Sheets?",
      answer:
        "Yes. Every report exports to CSV. Bulk operations and scheduled email exports available on Growth+ plans.",
    },
  ],
  "/vs/petpooja": [
    {
      question: "Why switch from Petpooja to RestroBomb?",
      answer:
        "Three main reasons: (1) cloud-native architecture so you don’t crash during Friday peak, (2) AI Brain included in Growth tier vs as an expensive add-on, (3) café plans from ₹999/month vs Petpooja’s ₹10,000+/year minimum.",
    },
    {
      question: "Can I migrate my menu and customer data from Petpooja?",
      answer:
        "Yes. Bulk import your menu via CSV. Customer database migration is supported via a one-time export-import flow — contact sales for hands-on help.",
    },
    {
      question: "Does RestroBomb support the same hardware as Petpooja?",
      answer:
        "Yes — Bluetooth thermal printers, USB receipt printers, LAN POS hardware, cash drawers, weighing scales (cloud kitchen). Same printer brands, same setup process.",
    },
  ],
  "/vs/dotpe": [
    {
      question: "Why switch from DotPe to RestroBomb?",
      answer:
        "DotPe charges ₹15,000+/year for what most cafes get from RestroBomb at ₹9,999/year. RestroBomb also includes the full kitchen display system, AI Brain, and inventory — all of which are paid add-ons on DotPe.",
    },
    {
      question: "Does RestroBomb work for delivery-only cloud kitchens?",
      answer:
        "Yes. Dedicated cloud-kitchen plans from ₹1,499/month with built-in Swiggy/Zomato sync via the Dyno integration.",
    },
  ],
  "/vs/posist": [
    {
      question: "Why switch from POSist to RestroBomb?",
      answer:
        "POSist is enterprise-tier pricing and complexity for a mid-sized restaurant’s needs. RestroBomb gives you the same KDS, inventory, and multi-channel order management at a fraction of the cost, and the AI Brain is included.",
    },
    {
      question: "Will RestroBomb scale to multi-location chains?",
      answer:
        "Yes. Pro Chain plans cover up to 5 branches with centralized menu management and consolidated reporting. Enterprise plans (5+) include white-label and API access.",
    },
  ],
  "/glossary": [
    {
      question: "What is a glossary in the context of restaurant software?",
      answer:
        "It’s a definition list of common terms restaurant operators encounter — KOT, KDS, POS, ARPU, AOV, BOM, table turnover, GST invoice, and more. Useful for new owners, kitchen staff, and anyone evaluating restaurant tech.",
    },
  ],
};
