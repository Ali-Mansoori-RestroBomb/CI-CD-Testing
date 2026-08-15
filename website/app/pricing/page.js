import SiteNav from '../../components/site/Nav';
import SiteFooter from '../../components/site/Footer';
import StickyDemoBar from '../../components/site/StickyDemoBar';
import MeshBackdrop from '../../components/site/MeshBackdrop';
import Reveal from '../../components/site/Reveal';
import SectionIntro from '../../components/site/SectionIntro';
import GlassPanel from '../../components/site/GlassPanel';
import DemoForm from '../../components/site/DemoForm';
import Faq from '../../components/site/Faq';
import PricingTables from '../../components/site/PricingTables';
import StructuredData from '../../components/StructuredData';
import { IN_EVERY_PLAN, PRICING_FAQS } from '../../data/pricing';
import { breadcrumbSchema, faqPageSchema } from '../../lib/seo/schema';

/**
 * Pricing.
 *
 * The argument is that the numbers are here at all: the whole comparison story
 * on this site is "you can work out your annual cost tonight without booking a
 * call". So the plans come first, the caveats are stated on the cards rather
 * than in a footnote, and what every plan includes is said once instead of
 * padding three tiers into looking identical.
 *
 * ?plan=qsr lands an ad on the right segment. That is read client-side inside
 * PricingTables rather than from `searchParams` here: this site is a static
 * export, and touching searchParams in a server component opts the route into
 * dynamic rendering, which fails the build outright.
 */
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

      <section className="relative z-10 pt-14 pb-10 md:pt-20">
        <div className="mx-auto w-[min(1100px,92%)]">
          <Reveal>
            <SectionIntro
              eyebrow="Pricing"
              title={<>Per outlet. Monthly. <span className="text-mesh-ember">Published in full.</span></>}
              sub="No setup fee, no per-order commission, no hardware to buy, and no number you have to book a call to find out. Pick the kind of place you run and the plans are below."
            />
          </Reveal>
        </div>
      </section>

      <section className="relative z-10 pb-14">
        <div className="mx-auto w-[min(1100px,92%)]">
          <PricingTables />
        </div>
      </section>

      <section className="relative z-10 border-t border-glassline py-14">
        <div className="mx-auto grid w-[min(1100px,92%)] gap-10 lg:grid-cols-[minmax(0,.8fr)_minmax(0,1.2fr)] lg:gap-16">
          <Reveal>
            <h2 className="text-[26px] font-semibold leading-[1.12] tracking-[-.032em] text-hi md:text-[32px]">In every plan</h2>
            <p className="mt-3 max-w-[42ch] text-[13.5px] leading-relaxed text-mid">
              Including the cheapest one. These are not the upgrade — they are the floor.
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

      <section className="relative z-10 border-t border-glassline py-20">
        <div className="mx-auto w-[min(680px,93%)]">
          <Reveal>
            <div className="mb-10 text-center">
              <h2 className="text-[30px] font-semibold leading-[1.1] tracking-[-.032em] text-hi md:text-[38px]">Not sure which one?</h2>
              <p className="mt-4 text-[15px] text-mid">
                Tell us what you run and we will say which plan fits — including when it is the cheaper one.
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
