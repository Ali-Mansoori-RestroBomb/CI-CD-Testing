import Nav from "@/components/Nav";
import Foot from "@/components/Foot";
import QuickAnswer from "@/components/QuickAnswer";
import { definedTermSetSchema, breadcrumbSchema, jsonLd } from "@/lib/seo/schema";

export const metadata = {
  title: "Restaurant Glossary | RestroBomb",
  description:
    "Definitions of common restaurant industry terms: KOT, KDS, POS, QR Menu, BOM, GST Invoice, AOV, ARPU, ETA, COGS, and more. India-focused.",
  alternates: { canonical: "https://restrobomb.com/glossary" },
  openGraph: {
    title: "Restaurant Glossary | RestroBomb",
    description:
      "Definitions of common restaurant industry terms used in Indian foodservice operations.",
    url: "https://restrobomb.com/glossary",
    type: "website",
  },
};

const GLOSSARY = [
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
      "Third-party platforms that take customer orders and pass them to restaurants for fulfillment. In India the main aggregators are Swiggy and Zomato. Aggregators charge commissions (typically 18-30%).",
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

const SECTIONS = [
  { letters: "A-D", filter: (t) => /^[A-D]/.test(t.term) },
  { letters: "E-K", filter: (t) => /^[E-K]/.test(t.term) },
  { letters: "L-R", filter: (t) => /^[L-R]/.test(t.term) },
  { letters: "S-Z", filter: (t) => /^[S-Z]/.test(t.term) },
];

const setSchema = definedTermSetSchema({
  name: "RestroBomb Restaurant Glossary",
  description:
    "Definitions of common restaurant industry terms used in Indian foodservice operations.",
  terms: GLOSSARY.map((g) => ({ term: g.term, definition: g.definition, url: g.related })),
});

const breadcrumbs = breadcrumbSchema([
  { name: "Home", url: "/" },
  { name: "Glossary", url: "/glossary" },
]);

export default function GlossaryPage() {
  return (
    <>
      <Nav variant="solid" />
      <main className="rb-legacy pt-16 bg-surface-base text-text-primary min-h-screen">
        <script type="application/ld+json" dangerouslySetInnerHTML={jsonLd(setSchema)} />
        <script type="application/ld+json" dangerouslySetInnerHTML={jsonLd(breadcrumbs)} />

        <div className="max-w-4xl mx-auto px-6 py-16">
          <nav className="text-sm text-text-tertiary mb-6" aria-label="Breadcrumb">
            <a href="/" className="hover:text-text-primary">Home</a>
            <span className="mx-2">/</span>
            <span className="text-text-secondary">Glossary</span>
          </nav>

          <header className="mb-12">
            <h1 className="font-display text-5xl lg:text-7xl uppercase tracking-tight leading-tight mb-4">
              Restaurant Glossary
            </h1>
            <p className="text-text-secondary text-lg max-w-2xl">
              Plain-English definitions of restaurant-industry terms — KOT, KDS, POS, BOM, AOV, GST Invoice, and {GLOSSARY.length - 6} more.
              India-focused.
            </p>
          </header>

          <QuickAnswer
            question="What is this glossary for?"
            answer={`This page defines ${GLOSSARY.length} common terms restaurant operators encounter when evaluating POS, KDS, inventory, and analytics software. Useful for new restaurant owners, kitchen staff, and anyone researching restaurant technology in India.`}
          />

          {SECTIONS.map(({ letters, filter }) => {
            const items = GLOSSARY.filter(filter);
            if (items.length === 0) return null;
            return (
              <section key={letters} className="mt-12">
                <h2 className="text-xs uppercase tracking-[0.3em] text-text-tertiary mb-6 border-b border-surface-border pb-2">
                  {letters}
                </h2>
                <dl className="space-y-8">
                  {items.map((g) => (
                    <div key={g.term} id={g.term.toLowerCase()} className="scroll-mt-24">
                      <dt className="mb-2">
                        <span className="font-display text-2xl uppercase tracking-tight text-text-primary">
                          {g.term}
                        </span>
                        {g.full && g.full !== g.term && (
                          <span className="text-text-tertiary text-sm ml-3">— {g.full}</span>
                        )}
                      </dt>
                      <dd className="text-text-secondary leading-relaxed">
                        {g.definition}
                        {g.related && (
                          <>
                            {" "}
                            <a href={g.related} className="text-amber-500 hover:text-amber-400 underline">
                              Related feature →
                            </a>
                          </>
                        )}
                      </dd>
                    </div>
                  ))}
                </dl>
              </section>
            );
          })}

          <div className="mt-16 pt-8 border-t border-surface-border text-center">
            <p className="text-text-secondary mb-4">Missing a term?</p>
            <a
              href="mailto:hello@restrobomb.com?subject=Glossary%20term%20suggestion"
              className="inline-flex items-center px-4 py-2 rounded-md bg-amber-500 text-surface-base font-medium text-sm hover:bg-amber-400 transition-colors"
            >
              Suggest a term
            </a>
          </div>
        </div>
      </main>
      <Foot variant="full" />
    </>
  );
}
