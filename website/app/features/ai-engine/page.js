import { BRAIN } from '../../../data/brainPage';
import { SITE } from '../../../data/site';
import SiteNav from '../../../components/site/Nav';
import SiteFooter from '../../../components/site/Footer';
import StickyDemoBar from '../../../components/site/StickyDemoBar';
import MeshBackdrop from '../../../components/site/MeshBackdrop';
import Reveal from '../../../components/site/Reveal';
import SectionIntro from '../../../components/site/SectionIntro';
import Button from '../../../components/site/Button';
import GlassPanel from '../../../components/site/GlassPanel';
import DemoForm from '../../../components/site/DemoForm';
import BrainStream from '../../../components/site/BrainStream';
import BrainDay from '../../../components/site/BrainDay';
import RiskLadder from '../../../components/site/RiskLadder';
import StructuredData from '../../../components/StructuredData';
import { breadcrumbSchema } from '../../../lib/seo/schema';

const url = 'https://restrobomb.com/features/ai-engine';

export const metadata = {
  title: 'The Brain — AI that acts on your restaurant’s own numbers',
  description:
    'Not a reports tab. RestroBomb’s brain reads the database that just billed your table, ranks what it finds by the rupees at stake, and attaches the button. See the twelve skills and exactly what it is allowed to do without asking.',
  alternates: { canonical: url },
  openGraph: {
    title: 'The Brain — AI that acts on your restaurant’s own numbers',
    description: 'Twelve skills, a day in the life, and the permission model in full.',
    url,
    type: 'website',
    siteName: 'RestroBomb',
    locale: 'en_IN',
  },
};

const crumbs = breadcrumbSchema([
  { name: 'Home', url: '/' },
  { name: 'The Brain', url: '/features/ai-engine' },
]);

export default function BrainPage() {
  return (
    /* No overflow-hidden on <main> — it would become the sticky header's
       containing scroller and the nav would stop pinning. Same warning as the
       homepage and globals.css. */
    <main className="relative bg-void text-hi">
      <StructuredData data={crumbs} />
      <MeshBackdrop />
      <SiteNav />

      {/* ── Hero: the claim, and one piece of advice big enough to read ── */}
      <section className="relative z-10 pt-16 pb-14 md:pt-24">
        <div className="mx-auto grid w-[min(1160px,92%)] items-center gap-12 lg:grid-cols-[minmax(0,1.02fr)_minmax(0,.98fr)] lg:gap-16">
          <Reveal>
            <p className="text-[11px] uppercase tracking-[.18em] text-low">{BRAIN.hero.eyebrow}</p>
            <h1 className="mt-4 text-[40px] font-semibold leading-[1.04] tracking-[-.04em] text-hi md:text-[56px]">
              {BRAIN.hero.title}
              <br />
              <span className="text-mesh-ember">{BRAIN.hero.titleAccent}</span>
            </h1>
            <p className="mt-6 max-w-[540px] text-[15.5px] leading-relaxed text-mid">{BRAIN.hero.sub}</p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Button href="/book-demo" track="brain_hero">{BRAIN.hero.ctaPrimary}</Button>
              <Button href="#a-day" variant="ghost" track="brain_hero_day">{BRAIN.hero.ctaSecondary}</Button>
            </div>
          </Reveal>

          <Reveal delay={90}>
            <BrainStream />
            <p className="mt-4 text-center text-[11.5px] leading-relaxed text-low">{BRAIN.hero.note}</p>
          </Reveal>
        </div>
      </section>

      {/* ── A day: the habit, at length ── */}
      <section id="a-day" className="relative z-10 scroll-mt-24 border-t border-glassline py-14">
        <div className="mx-auto grid w-[min(1160px,92%)] gap-10 lg:grid-cols-[minmax(0,.85fr)_minmax(0,1.15fr)] lg:gap-16">
          <Reveal>
            <SectionIntro
              eyebrow="A day with it"
              title="You don’t check on it. It checks in with you."
              sub="Every POS has a reports tab. You open it on the first of the month, if you remember. This turns up in the order the day happens."
            />
          </Reveal>
          <Reveal delay={80}>
            <h2 className="font-mono text-[11px] uppercase tracking-[.16em] text-low">A Tuesday.</h2>
            <BrainDay moments={BRAIN.day} />
          </Reveal>
        </div>
      </section>

      {/* ── The permission model. The reason to trust it, and the one thing
             no competitor puts on a page. ── */}
      <section className="relative z-10 border-t border-glassline py-14">
        <div className="mx-auto w-[min(1160px,92%)]">
          <Reveal>
            <SectionIntro eyebrow={BRAIN.risk.eyebrow} title={BRAIN.risk.title} sub={BRAIN.risk.sub} />
          </Reveal>
          <Reveal delay={80}>
            <RiskLadder
              levels={BRAIN.risk.levels}
              escalations={BRAIN.risk.escalations}
              footnote={BRAIN.risk.footnote}
            />
          </Reveal>
        </div>
      </section>

      {/* ── What it reads ── */}
      <section className="relative z-10 border-t border-glassline py-14">
        <div className="mx-auto w-[min(1160px,92%)]">
          <Reveal><SectionIntro eyebrow={BRAIN.reads.eyebrow} title={BRAIN.reads.title} /></Reveal>
          <div className="mt-7 grid gap-x-10 gap-y-7 sm:grid-cols-2">
            {BRAIN.reads.points.map((p, i) => (
              <Reveal key={p.title} delay={i * 60}>
                <h3 className="text-[14.5px] font-semibold tracking-[-.01em] text-hi">{p.title}</h3>
                <p className="mt-1.5 max-w-[46ch] text-[13.5px] leading-relaxed text-mid">{p.line}</p>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      {/* ── The twelve, with substance ── */}
      <section className="relative z-10 border-t border-glassline py-14">
        <div className="mx-auto w-[min(1160px,92%)]">
          <Reveal>
            <SectionIntro eyebrow={BRAIN.skills.eyebrow} title={BRAIN.skills.title} sub={BRAIN.skills.sub} />
          </Reveal>
          <Reveal delay={80}>
            {/* Scrolls inside itself; the page never scrolls sideways. */}
            <div className="mt-8 overflow-x-auto">
              <table className="w-full min-w-[640px] border-collapse text-left">
                <thead>
                  <tr className="border-b border-glassline">
                    <th scope="col" className="w-[22%] py-2.5 pr-5 text-[11px] font-medium uppercase tracking-[.14em] text-low">Skill</th>
                    <th scope="col" className="w-[36%] py-2.5 pr-5 text-[11px] font-medium uppercase tracking-[.14em] text-low">What it reads</th>
                    <th scope="col" className="py-2.5 text-[11px] font-medium uppercase tracking-[.14em] text-low">What it hands you</th>
                  </tr>
                </thead>
                <tbody>
                  {BRAIN.skills.rows.map((r) => (
                    <tr key={r.name} className="border-b border-glassline align-top">
                      <th scope="row" className="py-3 pr-5 text-[13.5px] font-semibold text-hi">{r.name}</th>
                      <td className="py-3 pr-5 text-[13px] leading-relaxed text-low">{r.reads}</td>
                      <td className="py-3 text-[13px] leading-relaxed text-mid">{r.gives}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-4 text-[12.5px] text-low">{BRAIN.skills.note}</p>
          </Reveal>
        </div>
      </section>

      {/* ── Ask ── */}
      <section className="relative z-10 border-t border-glassline py-14">
        <div className="mx-auto grid w-[min(1160px,92%)] gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:gap-16">
          <Reveal><SectionIntro eyebrow={BRAIN.ask.eyebrow} title={BRAIN.ask.title} sub={BRAIN.ask.sub} /></Reveal>
          <Reveal delay={80}>
            <ul className="space-y-2 lg:pt-8">
              {BRAIN.ask.examples.map((q) => (
                <li
                  key={q}
                  className="rb-bento-card rounded-2xl border border-glassline px-4 py-3 text-[13.5px] text-mid"
                >
                  <span className="mr-2 text-ember/70" aria-hidden="true">›</span>
                  {q}
                </li>
              ))}
            </ul>
          </Reveal>
        </div>
      </section>

      {/* ── Close ── */}
      <section className="relative z-10 border-t border-glassline py-20">
        <div className="mx-auto w-[min(680px,93%)]">
          <Reveal>
            <div className="mb-10 text-center">
              <h2 className="text-[30px] font-semibold leading-[1.1] tracking-[-.032em] text-hi md:text-[38px]">
                {BRAIN.close.title}
              </h2>
              <p className="mt-4 text-[15px] text-mid">{BRAIN.close.sub}</p>
            </div>
          </Reveal>
          <GlassPanel className="p-6 md:p-8"><DemoForm sourcePage="brain" /></GlassPanel>
        </div>
      </section>

      <SiteFooter />
      <StickyDemoBar sourcePage="brain" />
    </main>
  );
}
