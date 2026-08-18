/**
 * Restaurant vocabulary, defined.
 *
 * Moved out of app/glossary/page.js so the page is layout and this is content.
 * Definitions are of industry terms, not of our features — the point is that
 * somebody googling "what is a KOT" gets an answer rather than a pitch, and
 * the `related` link is where they go if the answer makes them curious.
 *
 * No claim about any vendor appears here, including the aggregator commission
 * range, which is stated as the commonly quoted band rather than as a fact
 * about Swiggy or Zomato specifically.
 */

export const GLOSSARY = [
  {
    term: "AOV",
    full: "Average Order Value",
    definition:
      "The average rupee value of a single order. AOV = total revenue / number of orders. Increasing AOV through upselling and combos is one of the fastest ways to grow restaurant revenue.",
    related: "/features/analytics",
  },
  {
    term: "Aggregator",
    full: "Food Aggregator",
    definition:
      "Third-party platforms that take customer orders and pass them to restaurants for fulfillment. In India the main aggregators are Swiggy and Zomato. Commission is negotiated per restaurant and is commonly quoted in the high teens to low thirties as a percentage of the order.",
    related: "/features/qr-ordering",
  },
  {
    term: "ARPU",
    full: "Average Revenue Per User",
    definition:
      "The average revenue generated per customer over a defined period. In restaurant SaaS, ARPU refers to revenue per merchant (restaurant), not per diner. Used for unit economics planning.",
  },
  {
    term: "BOM",
    full: "Bill of Materials (Recipe BOM)",
    definition:
      "The list of raw ingredients and quantities required to produce one unit of a menu item. BOM drives auto-decrement of stock on every order and is the foundation of food-cost percentage calculations.",
    related: "/features/inventory",
  },
  {
    term: "Cloud Kitchen",
    full: "Cloud Kitchen / Dark Kitchen / Virtual Restaurant",
    definition:
      "A restaurant model with no dine-in seating that serves customers exclusively through delivery (typically aggregators). Lower rent, higher delivery-platform dependency. Often runs multiple brands from one kitchen.",
    related: "/pricing",
  },
  {
    term: "COGS",
    full: "Cost of Goods Sold",
    definition:
      "The direct cost of ingredients used to produce the food sold in a period. COGS / revenue = food cost percentage. Indian restaurants typically target 28-35% food cost.",
    related: "/features/analytics",
  },
  {
    term: "DSR",
    full: "Daily Sales Report",
    definition:
      "End-of-day summary of total revenue, order count, payment-method breakdown, channel mix, and discounts. Required for daily reconciliation between POS, cash, and bank deposits.",
    related: "/features/analytics",
  },
  {
    term: "ETA",
    full: "Estimated Time of Arrival",
    definition:
      "Predicted minutes until an order is ready for the customer (dine-in or pickup) or arrives at the customer's address (delivery). Accurate ETAs reduce calls to the restaurant asking 'where's my order?'",
    related: "/features/kitchen-display",
  },
  {
    term: "Food Cost %",
    full: "Food Cost Percentage",
    definition:
      "COGS divided by food revenue, expressed as a percentage. The single most-tracked operational metric in restaurants. Indian sit-down restaurants target 28-35%; QSRs target lower.",
    related: "/features/inventory",
  },
  {
    term: "GST Invoice",
    full: "Goods and Services Tax Invoice",
    definition:
      "A tax-compliant invoice required for all Indian restaurant transactions, showing HSN/SAC codes, CGST + SGST breakdowns (or IGST for inter-state), and the restaurant's GSTIN. RestroBomb generates these automatically.",
    related: "/features/inventory",
  },
  {
    term: "KDS",
    full: "Kitchen Display System",
    definition:
      "A screen in the kitchen that replaces paper KOTs. Shows live orders, their preparation stage, and elapsed time. Reduces lost tickets, miscommunication, and the chaos of a paper-spike pile-up during peak service.",
    related: "/features/kitchen-display",
  },
  {
    term: "KOT",
    full: "Kitchen Order Ticket",
    definition:
      "The slip (paper or digital) sent from the front-of-house to the kitchen specifying what to cook. Traditionally printed on a thermal printer; modern KDS systems display KOTs on a screen instead.",
    related: "/features/kitchen-display",
  },
  {
    term: "Par Level",
    full: "Par Stock Level",
    definition:
      "The minimum quantity of an ingredient that should be on hand at all times. When stock drops below par, it's time to reorder. RestroBomb's Brain can suggest par levels based on actual consumption patterns.",
    related: "/features/inventory",
  },
  {
    term: "POS",
    full: "Point of Sale",
    definition:
      "The system used to take orders, process payments, and print bills. Modern POS systems are cloud-based and include inventory, reporting, and integrations. RestroBomb is a cloud-native POS plus KDS plus AI.",
    related: "/pricing",
  },
  {
    term: "PWA",
    full: "Progressive Web App",
    definition:
      "A website that behaves like an installed app — works offline, can be added to the home screen, sends push notifications — but is installed via the browser, not an app store. RestroBomb's customer-facing menu is a PWA.",
    related: "/features/qr-ordering",
  },
  {
    term: "QR Menu",
    full: "QR Code Menu / Scan-to-Order",
    definition:
      "A QR code printed on the table that customers scan to open the restaurant's menu in their phone browser. No app install required. Customers can browse, order, and (optionally) pay directly from the menu.",
    related: "/features/qr-ordering",
  },
  {
    term: "Stock Take",
    full: "Stock Take / Inventory Count",
    definition:
      "Physical counting of all ingredients on hand. Done weekly or monthly to reconcile actual stock against what the system says (variance). Variance flags theft, waste, recipe BOM errors, or supplier short-shipments.",
    related: "/features/inventory",
  },
  {
    term: "Table Turnover",
    full: "Table Turnover Rate",
    definition:
      "How many distinct parties are seated at a table during a service period. Higher turnover = more revenue from the same physical space. Reducing order, prep, and payment friction directly increases turnover.",
    related: "/features/analytics",
  },
  {
    term: "Upsell",
    full: "Upsell / Cross-sell",
    definition:
      "Suggesting additional or premium items to a customer at the point of order. 'Would you like cheese with that?' is upselling. AI-driven upsell suggestions in the customer PWA can lift AOV 15-30%.",
    related: "/features/ai-engine",
  },
  {
    term: "Variance",
    full: "Inventory Variance",
    definition:
      "The difference between the stock the system says you have and the stock physically on hand after a stock-take. Positive variance = system over-counted (waste, theft, BOM error). Negative variance = received-but-not-recorded stock.",
    related: "/features/inventory",
  },
];
