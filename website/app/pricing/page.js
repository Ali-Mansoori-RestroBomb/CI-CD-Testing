import SiteNav from '../../components/site/Nav';
import SiteFooter from '../../components/site/Footer';
import StickyDemoBar from '../../components/site/StickyDemoBar';
import MeshBackdrop from '../../components/site/MeshBackdrop';
import Reveal from '../../components/site/Reveal';
import SectionIntro from '../../components/site/SectionIntro';
import GlassPanel from '../../components/site/GlassPanel';
import DemoForm from '../../components/site/DemoForm';
import Faq from '../../components/site/Faq';
import PlanMatrix from '../../components/site/PlanMatrix';
import StructuredData from '../../components/StructuredData';
import { IN_EVERY_PLAN, WHY_QUOTED, PRICING_FAQS, PRICE_FROM, PRICE_PERIOD } from '../../data/pricing';
import { breadcrumbSchema, faqPageSchema } from '../../lib/seo/schema';

/**
 * Pricing — one number and a conversation.
 *
 * There is no plan table here on purpose; see the note at the top of
 * data/pricing.js. A page that withholds a price has one job the old one did
 * not: say WHY, immediately and without squirming, because a missing number
 * reads as an expensive one. So the reason sits above the fold and the "what
 * you get regardless" list does the work the table used to.
 */
export const metadata = {
  // No "| RestroBomb" — the root layout's title template appends it.
  title: 'Pricing — From ₹6,500 a Year, Quoted Per Outlet',
  description:
    'Starts at ₹6,500 a year. Priced per outlet with unlimited devices and staff, no setup fee and no per-order commission. Fifteen minutes and you get one number for the year.',
  alternates: { canonical: 'https://restrobomb.com/pricing' },
  openGraph: {
    title: 'RestroBomb pricing — from ₹6,500 a year',
    description:
      'Priced per outlet. Unlimited devices and staff, no setup fee, no commission. One number for the year, after fifteen minutes on your actual menu.',
    url: 'https://restrobomb.com/pricing',
    type: 'website',
    siteName: 'RestroBomb',
    locale: 'en_IN',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'RestroBomb pricing — from ₹6,500 a year',
    description: 'Per outlet, unlimited devices and staff, no setup fee, no commission.',
  },
};

export default function PricingPage() {
  const crumbs = breadcrumbSchema([
    { name: 'Home', url: '/' },
    { name: 'Pricing', url: '/pricing' },
  ]);

  return (
    <main className="relative bg-void text-hi">
      <StructuredData data={crumbs} />
      <StructuredData data={faqPageSchema(PRICING_FAQS)} />
      <MeshBackdrop />
      <SiteNav />

      <section className="relative z-10 pt-14 pb-12 md:pt-20">
        <div className="mx-auto w-[min(1100px,92%)]">
          <Reveal>
            <SectionIntro
              eyebrow="Pricing"
              title={<>Starts at {PRICE_FROM} <span className="text-mesh-ember">{PRICE_PERIOD}.</span></>}
              sub="Per outlet, with unlimited devices and unlimited staff logins. No setup fee, no hardware to buy from us, and no commission on your own orders. What it comes to for you depends on what you actually run, so we quote it in fifteen minutes rather than guess it on a page."
            />
          </Reveal>

          <Reveal delay={120}>
            <div className="mt-9 flex flex-wrap gap-3">
              <a
                href="#quote"
                data-track="pricing_quote"
                className="inline-flex rounded-full bg-gradient-to-b from-white to-[#e8e2ff] px-6 py-3 text-[14px] font-semibold text-[#170d2e] transition-opacity hover:opacity-90"
              >
                Get your number
              </a>
              <a
                href="/features/qr-ordering"
                className="inline-flex rounded-full border border-glassline px-6 py-3 text-[14px] font-semibold text-hi transition-colors hover:border-ember/40"
              >
                See what it does first
              </a>
            </div>
          </Reveal>
        </div>
      </section>

      <section className="relative z-10 border-t border-glassline py-14">
        <div className="mx-auto grid w-[min(1100px,92%)] gap-10 lg:grid-cols-[minmax(0,.8fr)_minmax(0,1.2fr)] lg:gap-16">
          <Reveal>
            <h2 className="text-[26px] font-semibold leading-[1.12] tracking-[-.032em] text-hi md:text-[32px]">
              Why we quote it
            </h2>
            <p className="mt-3 max-w-[42ch] text-[13.5px] leading-relaxed text-mid">
              A missing price usually means an expensive one, so here is the actual reason.
            </p>
          </Reveal>
          <Reveal delay={70}>
            <ol className="space-y-6">
              {WHY_QUOTED.map((w, i) => (
                <li key={w.title} className="flex gap-4">
                  <span className="mt-0.5 w-5 shrink-0 font-mono text-[12px] tabular-nums text-low">{String(i + 1).padStart(2, '0')}</span>
                  <span>
                    <span className="block text-[14.5px] font-semibold tracking-[-.01em] text-hi">{w.title}</span>
                    <span className="mt-1 block max-w-[54ch] text-[13.5px] leading-relaxed text-mid">{w.line}</span>
                  </span>
                </li>
              ))}
            </ol>
          </Reveal>
        </div>
      </section>

      <section className="relative z-10 border-t border-glassline py-14">
        <div className="mx-auto w-[min(1100px,92%)]">
          <Reveal>
            <h2 className="text-[26px] font-semibold leading-[1.12] tracking-[-.032em] text-hi md:text-[32px]">
              What separates the tiers
            </h2>
            <p className="mt-3 max-w-[62ch] text-[14px] leading-relaxed text-mid">
              The number is quoted, but what you would actually be getting is not a secret. Pick the
              kind of place you run and here is every tier, line by line, read off the same config
              the product gates on.
            </p>
          </Reveal>
          <div className="mt-8"><PlanMatrix /></div>
        </div>
      </section>

      <section className="relative z-10 border-t border-glassline py-14">
        <div className="mx-auto grid w-[min(1100px,92%)] gap-10 lg:grid-cols-[minmax(0,.8fr)_minmax(0,1.2fr)] lg:gap-16">
          <Reveal>
            <h2 className="text-[26px] font-semibold leading-[1.12] tracking-[-.032em] text-hi md:text-[32px]">
              In it at every size
            </h2>
            <p className="mt-3 max-w-[42ch] text-[13.5px] leading-relaxed text-mid">
              Whatever your quote comes to, none of this is the upgrade. It is the floor.
            </p>
          </Reveal>
          <Reveal delay={70}>
            <ul className="grid gap-3 sm:grid-cols-2">
              {IN_EVERY_PLAN.map((line) => (
                <li key={line} className="flex gap-2.5 text-[13.5px] leading-relaxed text-mid">
                  <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="mt-[4px] shrink-0 text-mesh-ember" aria-hidden="true">
                    <path d="M3 8.5l3.2 3.2L13 4.8" />
                  </svg>
                  <span className="min-w-0">{line}</span>
                </li>
              ))}
            </ul>
          </Reveal>
        </div>
      </section>

      <section className="relative z-10 border-t border-glassline py-14">
        <div className="mx-auto w-[min(820px,92%)]">
          <Reveal><h2 className="text-[26px] font-semibold leading-[1.12] tracking-[-.032em] text-hi md:text-[32px]">Questions people actually ask</h2></Reveal>
          <Reveal delay={70}><div className="mt-7"><Faq items={PRICING_FAQS} /></div></Reveal>
        </div>
      </section>

      <section id="quote" className="relative z-10 scroll-mt-24 border-t border-glassline py-20">
        <div className="mx-auto w-[min(680px,93%)]">
          <Reveal>
            <div className="mb-10 text-center">
              <h2 className="text-[30px] font-semibold leading-[1.1] tracking-[-.032em] text-hi md:text-[38px]">Get your number.</h2>
              <p className="mt-4 text-[15px] text-mid">
                Fifteen minutes on your own menu and your own channels, and you leave with one figure for the year — including when the answer is that you need less than you thought.
              </p>
            </div>
          </Reveal>
          <GlassPanel className="p-6 md:p-8"><DemoForm sourcePage="pricing" /></GlassPanel>
        </div>
      </section>

      <SiteFooter />
      <StickyDemoBar sourcePage="pricing" />
    </main>
  );
}
