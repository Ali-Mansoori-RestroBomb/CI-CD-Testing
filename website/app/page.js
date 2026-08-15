import { SITE } from '../data/site';
import stats from '../data/stats.json';
import { PAGE_FAQS } from '../data/page-faqs';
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
import BrainSkills from '../components/site/BrainSkills';
import CompetitorPeek from '../components/site/CompetitorPeek';
import SectionRail from '../components/site/SectionRail';
import StructuredData from '../components/StructuredData';
import { organizationSchema, websiteSchema, softwareApplicationSchema, breadcrumbSchema, faqPageSchema } from '../lib/seo/schema';

export const metadata = {
  title: 'RestroBomb — One System to Run Your Entire Restaurant',
  /* The outlet count is interpolated, not typed. It said "Live in 30+ outlets"
     while the file behind it said 31, and both were wrong by the time anyone
     read them — a number in prose is a number nobody re-runs. */
  description: `Billing, QR ordering, kitchen display, live inventory and AI insights — one system for cafes, QSRs and restaurants across India. Live in ${stats.outletsLive}+ outlets. Book a demo.`,
  alternates: { canonical: '/' },
};

/* The rail's labels, and the only list of the page's sections. Every id here
   must be an id rendered below — lib/homepage.test.js holds them together. */
const SECTIONS = [
  { id: 'counter-flow', label: 'At the counter' },
  { id: 'guest-order', label: 'At the table' },
  { id: 'delivery', label: 'Delivery' },
  { id: 'kiosk', label: 'Kiosk' },
  { id: 'brain', label: 'The brain' },
  { id: 'marketing', label: 'Marketing' },
  { id: 'compare', label: 'vs Petpooja' },
  { id: 'finale', label: 'Book a demo' },
];

const homeBreadcrumbs = breadcrumbSchema([{ name: 'Home', url: '/' }]);
const homeFaqs = PAGE_FAQS['/'] || [];
const homeFaqSchema = homeFaqs.length > 0 ? faqPageSchema(homeFaqs) : null;

export default function Home() {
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
      <SectionRail items={SECTIONS} />
      <Hero />

      {/* The numbers moved up here rather than out. They used to sit in their
          own band two thirds down the page — the trough NN/g's eyetracking
          puts at a quarter of the attention — and the hero, contrary to what
          the design assumed, never carried them. Proof belongs next to the
          claim it supports. */}
      <section className="relative z-10 border-y border-glassline py-12">
        <div className="mx-auto w-[min(1240px,93%)]">
          <Marquee />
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
          <Reveal><SectionIntro {...SITE.counterFlow} /></Reveal>
          <Reveal delay={80}><FrameSequence sequence="floor" mobileSequence="floor-m" className="mt-7" /></Reveal>
        </div>
      </section>

      <section id="guest-order" className="relative z-10 scroll-mt-28 border-t border-glassline py-12">
        <div className="mx-auto w-[min(1040px,92%)]">
          <Reveal>
            <FrameSequence sequence="guest" shape="phone" intro={<SectionIntro {...SITE.guestOrder} />} />
          </Reveal>
        </div>
      </section>

      <section id="delivery" className="relative z-10 scroll-mt-28 border-t border-glassline py-12">
        <div className="mx-auto w-[min(1040px,92%)]">
          <Reveal>
            {/* Mirrored: the frame sits left here and right in the sections
                either side of it, so the three portrait sections alternate
                instead of reading as one long column. */}
            <FrameSequence sequence="delivery" shape="phone" mirror intro={<SectionIntro {...SITE.delivery} />} />
          </Reveal>
        </div>
      </section>

      <section id="kiosk" className="relative z-10 scroll-mt-28 border-t border-glassline py-12">
        <div className="mx-auto w-[min(1040px,92%)]">
          <Reveal>
            <FrameSequence sequence="kiosk" shape="tablet" intro={<SectionIntro {...SITE.kiosk} />} />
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
          <div className="grid gap-10 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,.95fr)] lg:gap-16">
            <Reveal>
              <SectionIntro eyebrow={SITE.brain.eyebrow} title={SITE.brain.title} sub={SITE.brain.sub} />
              <p className="mt-4 max-w-[600px] text-[13px] leading-relaxed text-low">{SITE.brain.caveat}</p>
            </Reveal>
            <Reveal delay={80}>
              <div className="grid gap-7 sm:grid-cols-2 lg:pt-8">
                {[SITE.brain.contrast.them, SITE.brain.contrast.us].map((col, i) => (
                  <div key={col.title}>
                    <h3
                      className={`text-[11px] font-semibold uppercase tracking-[.14em] ${
                        i === 1 ? 'text-ember' : 'text-low'
                      }`}
                    >
                      {col.title}
                    </h3>
                    <ul className="mt-3 space-y-2.5">
                      {col.points.map((p) => (
                        <li
                          key={p}
                          className={`text-[13px] leading-relaxed ${i === 1 ? 'text-mid' : 'text-low'}`}
                        >
                          {p}
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            </Reveal>
          </div>
          <Reveal delay={100}>
            <h3 className="mt-9 text-[15px] font-semibold tracking-[-.015em] text-hi">{SITE.brain.skillsTitle}</h3>
            <BrainSkills skills={SITE.brain.skills} />
          </Reveal>
          <Reveal delay={140}>
            <div className="mt-8">
              <Button href="/features/ai-engine" variant="ghost" track="home_brain">See how the brain works</Button>
            </div>
          </Reveal>
        </div>
      </section>

      <section id="marketing" className="relative z-10 scroll-mt-28 border-t border-glassline py-12">
        <div className="mx-auto w-[min(1040px,92%)]">
          <Reveal><SectionIntro {...SITE.marketing} /></Reveal>
          <Reveal delay={80}><FrameSequence sequence="marketing" mobileSequence="marketing-m" className="mt-7" /></Reveal>
        </div>
      </section>

      <section id="compare" className="relative z-10 scroll-mt-28 border-t border-glassline py-14">
        <div className="mx-auto w-[min(1040px,92%)]">
          <Reveal><SectionIntro eyebrow={SITE.compare.eyebrow} title={SITE.compare.title} sub={SITE.compare.sub} /></Reveal>
          <Reveal delay={80}><div className="mt-8"><CompetitorPeek /></div></Reveal>
          <Reveal delay={120}>
            <p className="mt-7 text-[11.5px] text-low">{SITE.compare.quotesNote}</p>
          </Reveal>
        </div>
      </section>

      <section className="relative z-10 border-t border-glassline py-20">
        <div className="mx-auto w-[min(1040px,92%)]">
          <Reveal><SectionHeading title={SITE.howItWorks.title} align="left" /></Reveal>
          <div className="grid gap-10 md:grid-cols-3">
            {SITE.howItWorks.steps.map((s, i) => (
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
          <Reveal><SectionHeading title={SITE.fork.title} align="left" /></Reveal>
          <div className="grid gap-6 md:grid-cols-2">
            <Reveal><SegmentCard {...SITE.fork.cafes} /></Reveal>
            <Reveal delay={120}><SegmentCard {...SITE.fork.restaurants} /></Reveal>
          </div>
        </div>
      </section>

      <section className="relative z-10 py-20 text-center">
        <div className="mx-auto w-[min(760px,93%)]">
          <Reveal>
            <p className="text-3xl font-semibold tracking-[-.03em] text-hi md:text-4xl">{SITE.pricingAnchor.line}</p>
            <p className="mt-3 text-mid">{SITE.pricingAnchor.note}</p>
            <div className="mt-8 flex flex-wrap justify-center gap-3">
              <Button href="/pricing" variant="ghost" track="home_pricing_anchor">See pricing</Button>
              <Button href="/book-demo" track="home_pricing_anchor_demo">Book a demo</Button>
            </div>
          </Reveal>
        </div>
      </section>

      <section id="finale" className="relative z-10 scroll-mt-24 border-t border-glassline py-24">
        <div className="mx-auto w-[min(680px,93%)]">
          <Reveal><SectionHeading title={SITE.finale.title} sub={SITE.finale.sub} /></Reveal>
          <GlassPanel className="p-6 md:p-8"><DemoForm sourcePage="home_finale" /></GlassPanel>
        </div>
      </section>

      <SiteFooter />
      <StickyDemoBar sourcePage="home" />
    </main>
  );
}
