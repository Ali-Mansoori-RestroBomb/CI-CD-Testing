import { SITE } from '../../data/site';
import SiteNav from './Nav';
import SiteFooter from './Footer';
import StickyDemoBar from './StickyDemoBar';
import Reveal from './Reveal';
import Waveform from './Waveform';
import SectionHeading from './SectionHeading';
import Button from './Button';
import LogoBar from './LogoBar';
import StatCounter from './StatCounter';
import DemoForm from './DemoForm';
import Faq from './Faq';
import { IconMic, IconArrowRight, IconCheck, IconX } from './icons';
import { faqPageSchema, jsonLd } from '../../lib/seo/schema';

export default function SegmentPage({ data }) {
  const faqSchema = faqPageSchema(data.faqs.map((f) => ({ question: f.q, answer: f.a })));

  return (
    <main className="bg-paper text-ink">
      <script type="application/ld+json" dangerouslySetInnerHTML={jsonLd(faqSchema)} />
      <SiteNav tone="light" />

      {/* Hero */}
      <section className="pt-28 pb-16 md:pt-36 md:pb-20 border-b border-line">
        <div className="mx-auto max-w-4xl px-6 text-center">
          <Reveal>
            <h1 className="font-heading text-4xl md:text-6xl font-bold leading-[1.08] tracking-tight">{data.hero.headline}</h1>
            <p className="mx-auto mt-6 max-w-2xl text-lg text-ink-faint">{data.hero.sub}</p>
            <div className="mt-8 flex justify-center">
              <Button href="/book-demo" track={`${data.sourcePage}_hero`}>Book a demo</Button>
            </div>
            <Waveform className="mx-auto mt-12 justify-center" animate={false} />
          </Reveal>
        </div>
      </section>

      {/* Pains → answers */}
      <section className="py-20 md:py-24">
        <div className="mx-auto max-w-6xl px-6 grid gap-6 md:grid-cols-3">
          {data.pains.map((p, i) => (
            <Reveal key={p.pain} delay={i * 100}>
              <div className="h-full rounded-2xl border border-line bg-paper-raised p-6">
                <div className="flex items-start gap-2 text-ink-faint">
                  <IconX width={18} height={18} className="mt-0.5 shrink-0" />
                  <p className="font-medium line-through decoration-ink-faint/40">{p.pain}</p>
                </div>
                <div className="mt-4 flex items-start gap-2">
                  <IconCheck width={18} height={18} className="mt-0.5 shrink-0 text-accent-strong" />
                  <p className="font-semibold text-ink">{p.answer}</p>
                </div>
              </div>
            </Reveal>
          ))}
        </div>
      </section>

      {/* Walkthrough */}
      <section className="py-20 md:py-24 bg-paper-raised border-y border-line">
        <div className="mx-auto max-w-4xl px-6">
          <Reveal><SectionHeading title={data.walkthrough.title} /></Reveal>
          <ol className="space-y-8">
            {data.walkthrough.steps.map((s, i) => (
              <Reveal key={s.title} delay={i * 80}>
                <li className="flex gap-5">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-accent font-heading font-bold text-ink">{i + 1}</span>
                  <div>
                    <h3 className="font-heading text-lg font-bold">{s.title}</h3>
                    <p className="mt-1 text-ink-faint">{s.desc}</p>
                  </div>
                </li>
              </Reveal>
            ))}
          </ol>
        </div>
      </section>

      {/* Voice */}
      <section className="bg-ink py-20 md:py-24 text-paper">
        <div className="mx-auto max-w-3xl px-6 text-center">
          <Reveal>
            <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-accent/15 text-accent">
              <IconMic width={26} height={26} />
            </span>
            <h2 className="mt-6 font-heading text-3xl md:text-4xl font-bold">{data.voice.title}</h2>
            <p className="mt-3 text-lg text-paper/70">{data.voice.sub}</p>
            <Waveform tone="accent" className="mx-auto mt-8 justify-center" bars={28} />
            <div className="mt-8 space-y-3">
              {data.voice.commands.map((c) => (
                <div key={c} className="mx-auto flex max-w-md items-center gap-2 rounded-2xl rounded-br-sm bg-white/5 px-4 py-3 text-left">
                  <IconMic width={16} height={16} className="shrink-0 text-accent" />
                  <span className="text-paper">{c}</span>
                </div>
              ))}
            </div>
          </Reveal>
        </div>
      </section>

      {/* Proof */}
      <section className="py-20 md:py-24">
        <div className="mx-auto max-w-6xl px-6 text-center">
          <Reveal>
            <p className="font-heading text-2xl md:text-3xl font-bold">{data.proof.title}</p>
            <p className="mx-auto mt-4 max-w-2xl text-ink-faint">{data.proof.body}</p>
            <div className="mt-10 flex flex-wrap items-center justify-center gap-x-8 gap-y-4">
              {data.proof.logos.map((name) => (
                <span key={name} className="font-heading text-lg md:text-xl font-bold tracking-tight text-ink/70">{name}</span>
              ))}
            </div>
            <div className="mt-12 grid grid-cols-3 gap-6">
              {SITE.stats.map((s) => <StatCounter key={s.label} {...s} />)}
            </div>
          </Reveal>
        </div>
      </section>

      {/* Pricing anchor */}
      <section className="py-16 text-center border-t border-line bg-paper-raised">
        <div className="mx-auto max-w-3xl px-6">
          <Reveal>
            <p className="font-heading text-2xl md:text-3xl font-bold">{SITE.pricingAnchor.line}</p>
            <p className="mt-3 text-ink-faint">{data.pricingNote}</p>
            <div className="mt-8 flex flex-wrap justify-center gap-3">
              <Button href="/pricing" variant="ghost" track={`${data.sourcePage}_pricing`}>See pricing</Button>
              <Button href="/book-demo" track={`${data.sourcePage}_pricing_demo`}>Book a demo</Button>
            </div>
          </Reveal>
        </div>
      </section>

      {/* Demo form */}
      <section className="py-20 md:py-24">
        <div className="mx-auto max-w-2xl px-6">
          <Reveal>
            <SectionHeading title={SITE.finale.title} sub={SITE.finale.sub} />
          </Reveal>
          <div className="rounded-2xl border border-line bg-paper-raised p-6 md:p-8">
            <DemoForm sourcePage={data.sourcePage} />
          </div>
        </div>
      </section>

      {/* FAQ */}
      <section className="pb-24">
        <div className="mx-auto max-w-3xl px-6">
          <Reveal><SectionHeading title="Questions owners actually ask" /></Reveal>
          <Faq items={data.faqs} />
        </div>
      </section>

      <SiteFooter />
      <StickyDemoBar sourcePage={data.slug} />
    </main>
  );
}
