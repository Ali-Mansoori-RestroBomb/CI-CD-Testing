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
import { getPage } from '../../lib/content.js';
import { breadcrumbSchema, faqPageSchema } from '../../lib/seo/schema';
import { pageMetadata } from '../../lib/seo/meta.js';

/**
 * Pricing — one number and a conversation.
 *
 * There is no plan table here on purpose; see the note at the top of
 * data/pricing.js. A page that withholds a price has one job the old one did
 * not: say WHY, immediately and without squirming, because a missing number
 * reads as an expensive one. So the reason sits above the fold and the "what
 * you get regardless" list does the work the table used to.
 */
export const generateMetadata = () => pageMetadata('/pricing');

export default function PricingPage() {
  const page = getPage('/pricing');
  const crumbs = breadcrumbSchema([
    { name: 'Home', url: '/' },
    { name: 'Pricing', url: '/pricing' },
  ]);

  return (
    <main className="relative bg-void text-hi">
      <StructuredData data={crumbs} />
      <StructuredData data={faqPageSchema(page.faqs)} />
      <MeshBackdrop />
      <SiteNav />

      <section className="relative z-10 pt-14 pb-12 md:pt-20">
        <div className="mx-auto w-[min(1100px,92%)]">
          <Reveal>
            <SectionIntro eyebrow={page.hero.eyebrow} title={page.hero.title} titleAccent={page.hero.titleAccent} sub={page.hero.sub} />
          </Reveal>

          <Reveal delay={120}>
            <div className="mt-9 flex flex-wrap gap-3">
              <a
                href="#quote"
                data-track="pricing_quote"
                className="inline-flex rounded-full bg-gradient-to-b from-white to-[#e8e2ff] px-6 py-3 text-[14px] font-semibold text-[#170d2e] transition-opacity hover:opacity-90"
              >
                {page.hero.quoteCta}
              </a>
              <a
                href="/features/qr-ordering"
                className="inline-flex rounded-full border border-glassline px-6 py-3 text-[14px] font-semibold text-hi transition-colors hover:border-ember/40"
              >
                {page.hero.exploreCta}
              </a>
            </div>
          </Reveal>
        </div>
      </section>

      <section className="relative z-10 border-t border-glassline py-14">
        <div className="mx-auto grid w-[min(1100px,92%)] gap-10 lg:grid-cols-[minmax(0,.8fr)_minmax(0,1.2fr)] lg:gap-16">
          <Reveal>
            <h2 className="text-[26px] font-semibold leading-[1.12] tracking-[-.032em] text-hi md:text-[32px]">
              {page.why.title}
            </h2>
            <p className="mt-3 max-w-[42ch] text-[13.5px] leading-relaxed text-mid">
              {page.why.sub}
            </p>
          </Reveal>
          <Reveal delay={70}>
            <ol className="space-y-6">
              {page.why.items.map((w, i) => (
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
              {page.tiersIntro.title}
            </h2>
            <p className="mt-3 max-w-[62ch] text-[14px] leading-relaxed text-mid">
              {page.tiersIntro.sub}
            </p>
          </Reveal>
          <div className="mt-8"><PlanMatrix segments={page.segments} footer={page.matrixFooter} /></div>
        </div>
      </section>

      <section className="relative z-10 border-t border-glassline py-14">
        <div className="mx-auto grid w-[min(1100px,92%)] gap-10 lg:grid-cols-[minmax(0,.8fr)_minmax(0,1.2fr)] lg:gap-16">
          <Reveal>
            <h2 className="text-[26px] font-semibold leading-[1.12] tracking-[-.032em] text-hi md:text-[32px]">
              {page.everyPlan.title}
            </h2>
            <p className="mt-3 max-w-[42ch] text-[13.5px] leading-relaxed text-mid">
              {page.everyPlan.sub}
            </p>
          </Reveal>
          <Reveal delay={70}>
            <ul className="grid gap-3 sm:grid-cols-2">
              {page.everyPlan.items.map((line) => (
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
          <Reveal><h2 className="text-[26px] font-semibold leading-[1.12] tracking-[-.032em] text-hi md:text-[32px]">{page.faqTitle}</h2></Reveal>
          <Reveal delay={70}><div className="mt-7"><Faq items={page.faqs} /></div></Reveal>
        </div>
      </section>

      <section id="quote" className="relative z-10 scroll-mt-24 border-t border-glassline py-20">
        <div className="mx-auto w-[min(680px,93%)]">
          <Reveal>
            <div className="mb-10 text-center">
              <h2 className="text-[30px] font-semibold leading-[1.1] tracking-[-.032em] text-hi md:text-[38px]">{page.quote.title}</h2>
              <p className="mt-4 text-[15px] text-mid">
                {page.quote.sub}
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
