import { SITE } from '../data/site';
import AnnouncementBar from '../components/site/AnnouncementBar';
import SiteNav from '../components/site/Nav';
import SiteFooter from '../components/site/Footer';
import StickyDemoBar from '../components/site/StickyDemoBar';
import Hero from '../components/site/Hero';
import Marquee from '../components/site/Marquee';
import FeatureSlider from '../components/site/FeatureSlider';
import Reveal from '../components/site/Reveal';
import SectionHeading from '../components/site/SectionHeading';
import Button from '../components/site/Button';
import StatCounter from '../components/site/StatCounter';
import SegmentCard from '../components/site/SegmentCard';
import DemoForm from '../components/site/DemoForm';

export const metadata = {
  title: 'RestroBomb — One System to Run Your Entire Restaurant',
  description: 'Billing, QR ordering, kitchen display, live inventory and AI insights — one system for cafes, QSRs and restaurants across India. Live in 30+ outlets. Book a demo.',
  alternates: { canonical: '/' },
};

export default function Home() {
  return (
    <main className="bg-paper text-ink">
      <AnnouncementBar />
      <SiteNav tone="light" sticky={false} />
      <Hero />

      {/* Marquee brand bar */}
      <section className="py-14 border-y border-line">
        <div className="mx-auto max-w-7xl">
          <Marquee />
        </div>
      </section>

      {/* Feature slider */}
      <section id="features" className="py-24 scroll-mt-8">
        <div className="mx-auto max-w-6xl px-6">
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

      {/* Stats */}
      <section className="py-16 bg-paper-soft border-y border-line">
        <div className="mx-auto max-w-5xl px-6 grid grid-cols-3 gap-6">
          {SITE.stats.map((s) => (
            <Reveal key={s.label}><StatCounter {...s} /></Reveal>
          ))}
        </div>
      </section>

      {/* How it works */}
      <section className="py-24">
        <div className="mx-auto max-w-6xl px-6">
          <Reveal><SectionHeading title={SITE.howItWorks.title} /></Reveal>
          <div className="grid gap-10 md:grid-cols-3">
            {SITE.howItWorks.steps.map((s, i) => (
              <Reveal key={s.title} delay={i * 120}>
                <div>
                  <span className="flex h-11 w-11 items-center justify-center rounded-full bg-ink font-serif text-xl text-paper">{i + 1}</span>
                  <h3 className="mt-5 font-serif text-2xl text-ink">{s.title}</h3>
                  <p className="mt-2 text-ink-faint">{s.desc}</p>
                </div>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      {/* Segment fork */}
      <section className="py-24 bg-paper-soft border-y border-line">
        <div className="mx-auto max-w-6xl px-6">
          <Reveal><SectionHeading title={SITE.fork.title} /></Reveal>
          <div className="grid gap-6 md:grid-cols-2">
            <Reveal><SegmentCard {...SITE.fork.cafes} /></Reveal>
            <Reveal delay={120}><SegmentCard {...SITE.fork.restaurants} /></Reveal>
          </div>
        </div>
      </section>

      {/* Pricing anchor */}
      <section className="py-20 text-center">
        <div className="mx-auto max-w-3xl px-6">
          <Reveal>
            <p className="font-serif text-3xl md:text-4xl text-ink">{SITE.pricingAnchor.line}</p>
            <div className="mt-8 flex flex-wrap justify-center gap-3">
              <Button href="/pricing" variant="secondary" track="home_pricing_anchor">See pricing</Button>
              <Button href="/book-demo" track="home_pricing_anchor_demo">Book a demo</Button>
            </div>
          </Reveal>
        </div>
      </section>

      {/* Finale demo */}
      <section className="relative overflow-hidden bg-paper py-24 border-t border-line">
        <div className="relative mx-auto max-w-2xl px-6">
          <Reveal><SectionHeading title={SITE.finale.title} sub={SITE.finale.sub} /></Reveal>
          <div className="rounded-3xl border border-line bg-paper-raised p-6 md:p-8 shadow-[0_30px_80px_-40px_rgba(20,20,15,0.3)]">
            <DemoForm sourcePage="home_finale" />
          </div>
        </div>
      </section>

      <SiteFooter />
      <StickyDemoBar sourcePage="home" />
    </main>
  );
}
