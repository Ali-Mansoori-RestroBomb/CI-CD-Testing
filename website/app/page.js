import { SITE } from '../data/site';
import { PAGE_FAQS } from '../data/page-faqs';
import SiteNav from '../components/site/Nav';
import SiteFooter from '../components/site/Footer';
import StickyDemoBar from '../components/site/StickyDemoBar';
import MeshBackdrop from '../components/site/MeshBackdrop';
import Hero from '../components/site/Hero';
import Marquee from '../components/site/Marquee';
import FeatureSlider from '../components/site/FeatureSlider';
import Reveal from '../components/site/Reveal';
import SectionHeading from '../components/site/SectionHeading';
import Button from '../components/site/Button';
import StatCounter from '../components/site/StatCounter';
import SegmentCard from '../components/site/SegmentCard';
import DemoForm from '../components/site/DemoForm';
import GlassPanel from '../components/site/GlassPanel';
import FrameSequence from '../components/site/FrameSequence';
import StructuredData from '../components/StructuredData';
import { organizationSchema, websiteSchema, softwareApplicationSchema, breadcrumbSchema, faqPageSchema } from '../lib/seo/schema';

export const metadata = {
  title: 'RestroBomb — One System to Run Your Entire Restaurant',
  description: 'Billing, QR ordering, kitchen display, live inventory and AI insights — one system for cafes, QSRs and restaurants across India. Live in 30+ outlets. Book a demo.',
  alternates: { canonical: '/' },
};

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
      <Hero />

      <section className="relative z-10 border-y border-glassline py-14">
        <div className="mx-auto w-[min(1240px,93%)]"><Marquee /></div>
      </section>

      <section id="counter-flow" className="relative z-10 scroll-mt-28 py-12">
        <div className="mx-auto w-[min(1040px,92%)]">
          <Reveal>
            <p className="text-[11px] uppercase tracking-[.17em] text-low">{SITE.counterFlow.eyebrow}</p>
            <div className="mt-2.5 flex flex-wrap items-end justify-between gap-x-8 gap-y-1">
              <h2 className="max-w-[620px] text-[26px] font-semibold leading-[1.12] tracking-[-.032em] text-hi md:text-[32px]">
                {SITE.counterFlow.title}
              </h2>
              <span className="shrink-0 pb-1 text-[11px] text-low">{SITE.counterFlow.note}</span>
            </div>
            <p className="mt-2 max-w-[560px] text-[14.5px] text-mid">{SITE.counterFlow.sub}</p>
          </Reveal>
          <Reveal delay={80}><FrameSequence sequence="floor" className="mt-7" /></Reveal>
        </div>
      </section>

      <section id="features" className="relative z-10 scroll-mt-24 py-24">
        <div className="mx-auto w-[min(1180px,93%)]">
          <Reveal>
            <SectionHeading
              eyebrow="Everything, one system"
              title="Run the whole floor from a single screen."
              sub="Each piece solves a problem you feel every service. Click through — or watch it cycle."
            />
          </Reveal>
          <Reveal delay={80}><FeatureSlider /></Reveal>
        </div>
      </section>

      <section className="relative z-10 border-y border-glassline py-16">
        <div className="mx-auto grid w-[min(1000px,93%)] grid-cols-3 gap-6">
          {SITE.stats.map((s) => (<Reveal key={s.label}><StatCounter {...s} /></Reveal>))}
        </div>
      </section>

      <section className="relative z-10 py-24">
        <div className="mx-auto w-[min(1180px,93%)]">
          <Reveal><SectionHeading title={SITE.howItWorks.title} /></Reveal>
          <div className="grid gap-10 md:grid-cols-3">
            {SITE.howItWorks.steps.map((s, i) => (
              <Reveal key={s.title} delay={i * 120}>
                <div>
                  <span className="glass flex h-11 w-11 items-center justify-center rounded-full text-lg font-semibold">{i + 1}</span>
                  <h3 className="mt-5 text-2xl font-semibold tracking-[-.02em] text-hi">{s.title}</h3>
                  <p className="mt-2 text-mid">{s.desc}</p>
                </div>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      <section className="relative z-10 border-y border-glassline py-24">
        <div className="mx-auto w-[min(1180px,93%)]">
          <Reveal><SectionHeading title={SITE.fork.title} /></Reveal>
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

      <section className="relative z-10 border-t border-glassline py-24">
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
