import Nav from "@/components/Nav";
import Foot from "@/components/Foot";
import SmashCutBreak from "@/components/scrollytelling/SmashCutBreak";
import FinaleCTA from "@/components/scrollytelling/FinaleCTA";
import SmoothScroll from "@/components/scrollytelling/SmoothScroll";
import ScrollProgress from "@/components/scrollytelling/ScrollProgress";
import SceneCounter from "@/components/scrollytelling/SceneCounter";
import LazyScene from "@/components/scrollytelling/LazyScene";
import Scene01Door from "./(home)/_scenes/Scene01Door";
import Scene02WrongOrder from "./(home)/_scenes/Scene02WrongOrder";
import Scene03PassFire from "./(home)/_scenes/Scene03PassFire";
import Scene04Ledger from "./(home)/_scenes/Scene04Ledger";
import Scene05Scan from "./(home)/_scenes/Scene05Scan";
import Scene06Kds from "./(home)/_scenes/Scene06Kds";
import Scene07Brain from "./(home)/_scenes/Scene07Brain";
import Scene08Chai from "./(home)/_scenes/Scene08Chai";
import { PAGE_FAQS } from "@/data/page-faqs";
import {
  organizationSchema,
  websiteSchema,
  softwareApplicationSchema,
  breadcrumbSchema,
  videoObjectSchema,
  faqPageSchema,
  jsonLd,
} from "@/lib/seo/schema";

export const metadata = {
  title: "RestroBomb — Restaurant Management Software India | QR Ordering, KDS & AI Brain",
  description:
    "India's smartest restaurant management platform. QR scan-to-order, real-time kitchen display, AI-powered daily pulse & analytics. Cafe plans from ₹999/month. No app download needed.",
  alternates: {
    canonical: "https://restrobomb.com/",
    languages: {
      en: "https://restrobomb.com/",
      "en-IN": "https://restrobomb.com/",
    },
  },
  openGraph: {
    title: "RestroBomb — Restaurant Management Software India",
    description:
      "QR scan-to-order, real-time kitchen display, AI-powered daily pulse & analytics. Cafe plans from ₹999/month.",
    url: "https://restrobomb.com/",
    siteName: "RestroBomb",
    locale: "en_IN",
    type: "website",
    images: [{ url: "https://restrobomb.com/images/scenes/scene-08-hero.webp", width: 1440, height: 2560, alt: "RestroBomb cinematic still" }],
  },
  twitter: {
    card: "summary_large_image",
    title: "RestroBomb — Restaurant Management Software India",
    description:
      "QR scan-to-order, KDS, AI Brain. Cafe plans from ₹999/month. No app download needed.",
    images: ["https://restrobomb.com/images/scenes/scene-08-hero.webp"],
  },
};

const VIDEO_META = [
  {
    id: "01",
    name: "Friday Night, 9:14 PM — The Door",
    description: "The chaotic Friday-night queue at the door of a small Indian restaurant before adopting RestroBomb.",
  },
  {
    id: "02",
    name: "The Wrong Order",
    description: "A waiter scribbles an order on paper, the customer gets the wrong dish — the every-Friday problem.",
  },
  {
    id: "03",
    name: "The Pass on Fire",
    description: "A kitchen pass during peak service: paper KOTs piling up, chef sweating, bell unstruck.",
  },
  {
    id: "06",
    name: "The KDS Hums",
    description: "After RestroBomb: kitchen display screen with orders flowing through prep states, chef plating cleanly.",
  },
  {
    id: "08",
    name: "The Chai",
    description: "11:30 PM, closing time: the owner sips chai while the dashboard glows quietly — Friday done, numbers reconciled.",
  },
];

const HOME_FAQS = PAGE_FAQS["/"];

const SCHEMAS = [
  organizationSchema(),
  websiteSchema(),
  softwareApplicationSchema(),
  breadcrumbSchema([{ name: "Home", url: "/" }]),
  ...VIDEO_META.map((v) =>
    videoObjectSchema({
      name: v.name,
      description: v.description,
      thumbnailUrl: `/images/scenes/scene-${v.id}-hero.webp`,
      contentUrl: `/videos/scenes/scene-${v.id}.mp4`,
    })
  ),
  faqPageSchema(HOME_FAQS),
];

const FEATURES = [
  {
    href: "/features/qr-ordering",
    title: "QR Scan-to-Order",
    description: "Customers scan a table QR code and order from their phone browser — no app install required.",
  },
  {
    href: "/features/kitchen-display",
    title: "Kitchen Display System",
    description: "Orders flow live to the kitchen screen, color-coded by stage and station. No paper KOTs, no lost tickets.",
  },
  {
    href: "/features/ai-engine",
    title: "AI Brain",
    description: "Daily pulse, dish-of-the-day, inventory alerts, prep predictions, and review replies — powered by Claude.",
  },
  {
    href: "/features/inventory",
    title: "Inventory & Recipe BOM",
    description: "Auto-decrement stock on every order. Par-level alerts. Supplier management. GST-compliant invoicing.",
  },
  {
    href: "/features/analytics",
    title: "Analytics & Forecasts",
    description: "Today's report, channel mix, top items, staff performance, 30-day revenue forecast.",
  },
];

export default function Home() {
  return (
    <main className="bg-surface-base text-text-primary">
      {SCHEMAS.map((schema, i) => (
        <script key={i} type="application/ld+json" dangerouslySetInnerHTML={jsonLd(schema)} />
      ))}

      <a
        href="#finale"
        className="sr-only focus:not-sr-only focus:absolute focus:top-4 focus:left-4 focus:z-[100] bg-amber-500 text-surface-base px-4 py-2 rounded"
      >
        Skip to demo form
      </a>
      <SmoothScroll />
      <ScrollProgress />
      <SceneCounter />
      <Nav variant="transparent" />

      {/* Act I — Before. Scene 01 mounts eagerly so it can be the LCP
          element. Scenes 2-8 defer-mount via LazyScene — each only hydrates
          when the user gets within ~1 viewport, cutting initial JS work and
          memory pressure dramatically. */}
      <Scene01Door />
      <LazyScene height="300vh"><Scene02WrongOrder /></LazyScene>
      <LazyScene height="300vh"><Scene03PassFire /></LazyScene>
      <LazyScene height="300vh"><Scene04Ledger /></LazyScene>

      {/* Act break */}
      <LazyScene height="200vh"><SmashCutBreak /></LazyScene>

      {/* Act II — After */}
      <LazyScene height="300vh"><Scene05Scan /></LazyScene>
      <LazyScene height="300vh"><Scene06Kds /></LazyScene>
      <LazyScene height="300vh"><Scene07Brain /></LazyScene>
      <LazyScene height="300vh"><Scene08Chai /></LazyScene>

      {/* Finale */}
      <FinaleCTA />

      {/* Crawlable content — visually subordinate but fully indexable */}
      <section className="bg-surface-base border-t border-surface-border">
        <details className="max-w-3xl mx-auto px-6 py-12 group">
          <summary className="cursor-pointer text-text-secondary hover:text-text-primary list-none flex items-center gap-2">
            <span className="text-xs uppercase tracking-[0.3em]">Read the story</span>
            <span className="transition-transform group-open:rotate-90">→</span>
          </summary>

          <div className="mt-10 space-y-12 text-text-secondary leading-relaxed">
            <section>
              <h2 className="text-2xl font-medium text-text-primary mb-4">What is RestroBomb?</h2>
              <p className="mb-3">
                RestroBomb is India's restaurant management platform combining QR scan-to-order, a real-time kitchen
                display system, inventory tracking, and an AI Brain for daily insights. Café plans start at ₹999/month;
                restaurant plans from ₹1,799/month; cloud kitchen plans from ₹1,499/month.
              </p>
              <p>
                Built cloud-native so it doesn't crash during peak service. Customer-facing menus open as a Progressive
                Web App in any phone browser — no app store install required. The kitchen display, dashboard, and
                analytics all run in any modern browser. Print KOTs and bills to Bluetooth, USB, or LAN thermal printers
                via our desktop print agent.
              </p>
            </section>

            <section>
              <h2 className="text-2xl font-medium text-text-primary mb-4">The Friday Night problem</h2>
              <p className="mb-3">
                It's 9:14 PM on a Friday in Bengaluru. A small dining restaurant — twelve tables, four staff, one chef
                holding the line. Outside the glass door, a queue is forming in monsoon rain. The hostess turns customers
                away because there's nowhere to seat them. <em>"Sir, 20 minute aur."</em>
              </p>
              <p className="mb-3">
                Inside, a waiter scribbles an order on a notepad. The order lands at the kitchen pass — wrong dish. The
                customer points angrily at the menu. A refund will be eaten tonight. At the pass, paper KOT slips pile up
                on a spike, curling from the heat lamp. The chef shouts for Table 7's order, drowned out by the hood roar.
                Twelve tickets behind. The kitchen can't see what's coming next.
              </p>
              <p className="mb-3">
                Three hours after closing, the owner sits with a paper ledger and a calculator. 11:47 PM. The numbers
                don't add up. Tomorrow he'll re-do the count, lose another two hours, and still not know what to prep.
              </p>
              <p>
                This is the story RestroBomb was built for — and the story RestroBomb ends. Same Friday, different
                restaurant: customers scan a QR code at the table and order from their phone. Orders flow straight to a
                kitchen display screen that color-codes by stage. The AI Brain pings the owner mid-service: <em>"You'll
                run out of dosa batter in 90 minutes. Reorder?"</em> At 11:30 PM the owner closes the laptop, sips chai,
                and goes home. Daily pulse already done.
              </p>
            </section>

            <section>
              <h2 className="text-2xl font-medium text-text-primary mb-4">How RestroBomb solves it</h2>
              <dl className="space-y-6">
                {FEATURES.map((f) => (
                  <div key={f.href}>
                    <dt className="font-medium text-text-primary mb-1">
                      <a href={f.href} className="hover:text-amber-500 transition-colors">
                        {f.title} →
                      </a>
                    </dt>
                    <dd>{f.description}</dd>
                  </div>
                ))}
              </dl>
              <p className="mt-6 text-sm text-text-tertiary">
                Compare RestroBomb against{" "}
                <a href="/vs/petpooja" className="text-amber-500 hover:text-amber-400 underline">Petpooja</a>,{" "}
                <a href="/vs/dotpe" className="text-amber-500 hover:text-amber-400 underline">DotPe</a>, and{" "}
                <a href="/vs/posist" className="text-amber-500 hover:text-amber-400 underline">POSist</a>. See the full{" "}
                <a href="/pricing" className="text-amber-500 hover:text-amber-400 underline">pricing</a> and{" "}
                <a href="/faq" className="text-amber-500 hover:text-amber-400 underline">FAQ</a>.
              </p>
            </section>

            <section>
              <h2 className="text-2xl font-medium text-text-primary mb-6">Frequently asked questions</h2>
              <dl className="space-y-6">
                {HOME_FAQS.map((f) => (
                  <div key={f.question}>
                    <dt className="font-medium text-text-primary mb-2">{f.question}</dt>
                    <dd>{f.answer}</dd>
                  </div>
                ))}
              </dl>
              <p className="mt-6 text-sm text-text-tertiary">
                More on the{" "}
                <a href="/faq" className="text-amber-500 hover:text-amber-400 underline">FAQ page</a>.
              </p>
            </section>
          </div>
        </details>
      </section>

      <Foot variant="minimal" />
    </main>
  );
}
