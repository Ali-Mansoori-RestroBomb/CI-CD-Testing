import { SITE } from '../data/site';
import SiteNav from '../components/site/Nav';
import SiteFooter from '../components/site/Footer';
import StickyDemoBar from '../components/site/StickyDemoBar';
import MeshBackdrop from '../components/site/MeshBackdrop';
import Hero from '../components/site/Hero';
import Marquee from '../components/site/Marquee';
import Reveal from '../components/site/Reveal';
import SectionHeading from '../components/site/SectionHeading';
import SectionIntro from '../components/site/SectionIntro';
import Button from '../components/site/Button';
import StatCounter from '../components/site/StatCounter';
import SegmentCard from '../components/site/SegmentCard';
import DemoForm from '../components/site/DemoForm';
import GlassPanel from '../components/site/GlassPanel';
import FrameSequence from '../components/site/FrameSequence';
import BrainDay from '../components/site/BrainDay';
import CompetitorPeek from '../components/site/CompetitorPeek';
import SectionRail from '../components/site/SectionRail';
import StructuredData from '../components/StructuredData';
import { organizationSchema, websiteSchema, softwareApplicationSchema, breadcrumbSchema, faqPageSchema } from '../lib/seo/schema';
import { getPage } from '../lib/content.js';
import { pageMetadata } from '../lib/seo/meta.js';

export const generateMetadata = () => pageMetadata('/');
console.log(1);

const homeBreadcrumbs = breadcrumbSchema([{ name: 'Home', url: '/' }]);

export default function Home() {
  // The copy is the page's CMS content (data/pages/home.js while on code).
  // Every id the section rail links to is rendered below — lib/integrity.js
  // and lib/homepage.test.js hold them together.
  const home = getPage('/');
  const homeFaqSchema = home.faqs.length > 0 ? faqPageSchema(home.faqs) : null;

  return (
    /* No `overflow-hidden` here. `<main>` sits between the document scroller and
       the sticky header, and any ancestor with a non-visible overflow becomes the
       sticky element's containing scroller — which never scrolls, so the nav stops
       pinning and scrolls away with the page. Measured: header top -1500 after a
       1500px scroll with overflow:hidden, 0 with overflow:visible. globals.css
       carries the same warning about <body>. Clip on the child that overflows —
       Hero and the escalator already do. */
    <main className="relative bg-void text-hi">
      <StructuredData data={organizationSchema()} />
      <StructuredData data={websiteSchema()} />
      <StructuredData data={softwareApplicationSchema()} />
      <StructuredData data={homeBreadcrumbs} />
      {homeFaqSchema && <StructuredData data={homeFaqSchema} />}

      <MeshBackdrop />
      <SiteNav />
      <SectionRail items={home.sections} />
      <Hero hero={home.hero} stats={SITE.stats} />

      {/* The numbers moved up here rather than out. They used to sit in their
          own band two thirds down the page — the trough NN/g's eyetracking
          puts at a quarter of the attention — and the hero, contrary to what
          the design assumed, never carried them. Proof belongs next to the
          claim it supports. */}
      <section className="relative z-10 border-y border-glassline py-12">
        <div className="mx-auto w-[min(1240px,93%)]">
          <Marquee trustLine={home.trustLine} />
          <div className="mt-9 grid grid-cols-3 gap-3 border-t border-glassline pt-9 sm:gap-6">
            {SITE.stats.map((s) => (<Reveal key={s.label} className="min-w-0"><StatCounter {...s} /></Reveal>))}
          </div>
        </div>
      </section>

      {/* Sections 2-5 are one run: the four ways an order arrives. Counter,
          the guest's own phone, your delivery, the kiosk. Each is a screenful,
          each is real captures, and together they replace the six-tab feature
          slider that used to argue the same thing with drawn panels. */}
      <section id="counter-flow" className="relative z-10 scroll-mt-28 py-12">
        <div className="mx-auto w-[min(1040px,92%)]">
          <Reveal><SectionIntro {...home.counterFlow} /></Reveal>
          <Reveal delay={80}><FrameSequence sequence="floor" mobileSequence="floor-m" journeys={home.journeys} className="mt-7" /></Reveal>
        </div>
      </section>

      <section id="guest-order" className="relative z-10 scroll-mt-28 border-t border-glassline py-12">
        <div className="mx-auto w-[min(1040px,92%)]">
          <Reveal>
            <FrameSequence sequence="guest" shape="phone" journeys={home.journeys} intro={<SectionIntro {...home.guestOrder} />} />
          </Reveal>
        </div>
      </section>

      <section id="delivery" className="relative z-10 scroll-mt-28 border-t border-glassline py-12">
        <div className="mx-auto w-[min(1040px,92%)]">
          <Reveal>
            {/* Mirrored: the frame sits left here and right in the sections
                either side of it, so the three portrait sections alternate
                instead of reading as one long column. */}
            <FrameSequence sequence="delivery" shape="phone" mirror journeys={home.journeys} intro={<SectionIntro {...home.delivery} />} />
          </Reveal>
        </div>
      </section>

      <section id="kiosk" className="relative z-10 scroll-mt-28 border-t border-glassline py-12">
        <div className="mx-auto w-[min(1040px,92%)]">
          <Reveal>
            <FrameSequence sequence="kiosk" shape="tablet" journeys={home.journeys} intro={<SectionIntro {...home.kiosk} />} />
          </Reveal>
        </div>
      </section>

      <section id="brain" className="relative z-10 scroll-mt-28 border-t border-glassline py-14">
        <div className="mx-auto w-[min(1040px,92%)]">
          {/* No screenshot here on purpose. These panels only fill with
              anything worth photographing when they are pointed at a real
              restaurant's data and a live model key, and a mocked-up
              dashboard would be exactly the invented UI this page forbids.
              The argument is made in words; the frames above prove the
              product the words belong to. */}
          <div className="grid gap-10 lg:grid-cols-[minmax(0,.92fr)_minmax(0,1.08fr)] lg:gap-16">
            <Reveal>
              <SectionIntro eyebrow={home.brain.eyebrow} title={home.brain.title} sub={home.brain.sub} />
              <p className="mt-4 max-w-[600px] text-[13px] leading-relaxed text-low">{home.brain.caveat}</p>
            </Reveal>
            {/* The day sits beside the argument rather than under it: the
                claim and its evidence should be readable in one glance. */}
            <Reveal delay={80}>
              <h3 className="font-mono text-[11px] uppercase tracking-[.16em] text-low">{home.brain.dayTitle}</h3>
              <BrainDay moments={home.brain.day} />
            </Reveal>
          </div>
          <Reveal delay={120}>
            <div className="mt-10 border-t border-glassline pt-6">
              <h3 className="text-[13px] font-semibold tracking-[-.01em] text-hi">
                {home.brain.skillsTitle}
                <span className="ml-2 font-normal text-low">{home.brain.skillsNote}</span>
              </h3>
              <p className="mt-2.5 max-w-[860px] text-[13.5px] leading-relaxed text-mid">
                {home.brain.skills.map((s, i) => (
                  <span key={s.name}>
                    {i > 0 && <span className="text-low"> · </span>}
                    {s.name}
                  </span>
                ))}
              </p>
            </div>
          </Reveal>
          <Reveal delay={140}>
            <div className="mt-8">
              <Button href="/features/ai-engine" variant="ghost" track="home_brain">{home.brain.cta}</Button>
            </div>
          </Reveal>
        </div>
      </section>

      <section id="marketing" className="relative z-10 scroll-mt-28 border-t border-glassline py-12">
        <div className="mx-auto w-[min(1040px,92%)]">
          <Reveal><SectionIntro {...home.marketing} /></Reveal>
          <Reveal delay={80}><FrameSequence sequence="marketing" mobileSequence="marketing-m" journeys={home.journeys} className="mt-7" /></Reveal>
        </div>
      </section>

      <section id="compare" className="relative z-10 scroll-mt-28 border-t border-glassline py-14">
        <div className="mx-auto w-[min(1040px,92%)]">
          <Reveal><SectionIntro eyebrow={home.compare.eyebrow} title={home.compare.title} sub={home.compare.sub} /></Reveal>
          <Reveal delay={80}><div className="mt-8"><CompetitorPeek /></div></Reveal>
        </div>
      </section>

      <section className="relative z-10 border-t border-glassline py-20">
        <div className="mx-auto w-[min(1040px,92%)]">
          <Reveal><SectionHeading title={home.howItWorks.title} align="left" /></Reveal>
          <div className="grid gap-10 md:grid-cols-3">
            {home.howItWorks.steps.map((s, i) => (
              <Reveal key={s.title} delay={i * 120}>
                <div>
                  <span className="glass flex h-11 w-11 items-center justify-center rounded-full text-lg font-semibold">{i + 1}</span>
                  <h3 className="mt-5 text-xl font-semibold tracking-[-.02em] text-hi">{s.title}</h3>
                  <p className="mt-2 text-mid">{s.desc}</p>
                </div>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      {/* The fork stays. Cutting it was tempting — the sections above already
          segment by channel — but it is the homepage's only doorway to
          /for/cafes and /for/restaurants, which are live and converted, and
          Wave 1 already shipped one whole class of orphaned-route bug. */}
      <section className="relative z-10 border-t border-glassline py-20">
        <div className="mx-auto w-[min(1040px,92%)]">
          <Reveal><SectionHeading title={home.fork.title} align="left" /></Reveal>
          <div className="grid gap-6 md:grid-cols-2">
            <Reveal><SegmentCard {...home.fork.cafes} prompt={home.fork.prompt} cta={home.fork.cta} /></Reveal>
            <Reveal delay={120}><SegmentCard {...home.fork.restaurants} prompt={home.fork.prompt} cta={home.fork.cta} /></Reveal>
          </div>
        </div>
      </section>

      <section className="relative z-10 py-20 text-center">
        <div className="mx-auto w-[min(760px,93%)]">
          <Reveal>
            <p className="text-3xl font-semibold tracking-[-.03em] text-hi md:text-4xl">{home.pricingAnchor.line}</p>
            <p className="mt-3 text-mid">{home.pricingAnchor.note}</p>
            <div className="mt-8 flex flex-wrap justify-center gap-3">
              <Button href="/pricing" variant="ghost" track="home_pricing_anchor">{home.pricingAnchor.pricingCta}</Button>
              <Button href="/book-demo" track="home_pricing_anchor_demo">{home.pricingAnchor.demoCta}</Button>
            </div>
          </Reveal>
        </div>
      </section>

      <section id="finale" className="relative z-10 scroll-mt-24 border-t border-glassline py-24">
        <div className="mx-auto w-[min(680px,93%)]">
          <Reveal><SectionHeading title={home.finale.title} sub={home.finale.sub} /></Reveal>
          <GlassPanel className="p-6 md:p-8"><DemoForm sourcePage="home_finale" /></GlassPanel>
        </div>
      </section>

      <SiteFooter />
      <StickyDemoBar sourcePage="home" />
    </main>
  );
}
