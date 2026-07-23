import { SITE } from '../data/site';
import SiteNav from '../components/site/Nav';
import SiteFooter from '../components/site/Footer';
import StickyDemoBar from '../components/site/StickyDemoBar';
import VoiceHero from '../components/site/VoiceHero';
import Reveal from '../components/site/Reveal';
import Waveform from '../components/site/Waveform';
import SectionHeading from '../components/site/SectionHeading';
import Button from '../components/site/Button';
import StatCounter from '../components/site/StatCounter';
import LogoBar from '../components/site/LogoBar';
import SegmentCard from '../components/site/SegmentCard';
import DemoForm from '../components/site/DemoForm';
import { IconMic, IconQr, IconScreen, IconBox, IconSpark, IconChat, IconArrowRight } from '../components/site/icons';

export const metadata = {
  title: 'RestroBomb — India’s First Restaurant POS You Can Talk To',
  description: 'Voice-operated POS, QR ordering, kitchen display, inventory and AI — one system for cafes, QSRs and restaurants. Live in Mumbai. Book a 15-minute demo.',
  alternates: { canonical: '/' },
};

const TILE_ICONS = { pos: IconMic, qr: IconQr, kds: IconScreen, inventory: IconBox, ai: IconSpark, whatsapp: IconChat };

export default function Home() {
  return (
    <main className="bg-paper text-ink">
      <SiteNav tone="dark" />
      <VoiceHero />

      <section className="py-16 border-b border-line">
        <div className="mx-auto max-w-6xl px-6">
          <Reveal><LogoBar /></Reveal>
          <Reveal delay={100}>
            <div className="mt-12 grid grid-cols-3 gap-6">
              {SITE.stats.map((s) => <StatCounter key={s.label} {...s} />)}
            </div>
          </Reveal>
        </div>
      </section>

      <section id="voice" className="py-24 scroll-mt-16">
        <div className="mx-auto max-w-6xl px-6">
          <Reveal><SectionHeading eyebrow="The full OS" title={SITE.osGrid.title} sub={SITE.osGrid.sub} /></Reveal>
          <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {SITE.osGrid.tiles.map((t, i) => {
              const Icon = TILE_ICONS[t.key];
              return (
                <Reveal key={t.key} delay={i * 80}>
                  <a href={t.href} className="group block h-full rounded-2xl border border-line bg-paper-raised p-6 transition-shadow hover:shadow-lg">
                    <Icon className="text-accent-strong" />
                    <h3 className="mt-4 font-heading text-xl font-bold">{t.title}</h3>
                    <p className="mt-2 text-ink-faint">{t.desc}</p>
                    <span className="mt-4 inline-flex items-center gap-1 text-sm font-semibold text-accent-strong">
                      Learn more <IconArrowRight width={16} height={16} className="transition-transform group-hover:translate-x-1" />
                    </span>
                  </a>
                </Reveal>
              );
            })}
          </div>
        </div>
      </section>

      <section className="py-24 bg-paper-raised border-y border-line">
        <div className="mx-auto max-w-6xl px-6">
          <Reveal><SectionHeading title={SITE.howItWorks.title} /></Reveal>
          <div className="grid gap-10 md:grid-cols-3">
            {SITE.howItWorks.steps.map((s, i) => (
              <Reveal key={s.title} delay={i * 120}>
                <div className="flex gap-4">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-accent font-heading font-bold text-ink">{i + 1}</span>
                  <div><h3 className="font-heading text-lg font-bold">{s.title}</h3><p className="mt-1 text-ink-faint">{s.desc}</p></div>
                </div>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      <section className="py-24">
        <div className="mx-auto max-w-6xl px-6">
          <Reveal><SectionHeading title={SITE.fork.title} /></Reveal>
          <div className="grid gap-6 md:grid-cols-2">
            <Reveal><SegmentCard {...SITE.fork.cafes} /></Reveal>
            <Reveal delay={120}><SegmentCard {...SITE.fork.restaurants} /></Reveal>
          </div>
        </div>
      </section>

      <section className="py-20 text-center border-t border-line">
        <div className="mx-auto max-w-3xl px-6">
          <Reveal>
            <Waveform className="mx-auto mb-6 justify-center" animate={false} />
            <p className="font-heading text-2xl md:text-3xl font-bold">{SITE.pricingAnchor.line}</p>
            <div className="mt-8 flex flex-wrap justify-center gap-3">
              <Button href="/pricing" variant="ghost" track="home_pricing_anchor">See pricing</Button>
              <Button href="/book-demo" track="home_pricing_anchor_demo">Book a demo</Button>
            </div>
          </Reveal>
        </div>
      </section>

      <section className="bg-ink py-24 text-paper">
        <div className="mx-auto max-w-2xl px-6">
          <Reveal>
            <h2 className="text-center font-heading text-3xl md:text-5xl font-bold">{SITE.finale.title}</h2>
            <p className="mt-3 mb-10 text-center text-lg text-paper/70">{SITE.finale.sub}</p>
          </Reveal>
          <DemoForm sourcePage="home_finale" tone="dark" />
        </div>
      </section>

      <SiteFooter />
      <StickyDemoBar sourcePage="home" />
    </main>
  );
}
