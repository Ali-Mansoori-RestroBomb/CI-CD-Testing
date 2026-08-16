import SiteNav from '../../components/site/Nav';
import SiteFooter from '../../components/site/Footer';
import StickyDemoBar from '../../components/site/StickyDemoBar';
import MeshBackdrop from '../../components/site/MeshBackdrop';
import Reveal from '../../components/site/Reveal';
import SectionIntro from '../../components/site/SectionIntro';
import GlassPanel from '../../components/site/GlassPanel';
import DemoForm from '../../components/site/DemoForm';
import Faq from '../../components/site/Faq';
import ShiftTape from '../../components/site/ShiftTape';
import { CharChotu } from '../../components/site/characters';
import { ART } from '../../components/site/illustrations';
import StructuredData from '../../components/StructuredData';
import { RULES, HINGLISH, STATUS, CHOTU_FAQS } from '../../data/chotu';
import { breadcrumbSchema, faqPageSchema } from '../../lib/seo/schema';

/**
 * Chotu.
 *
 * The page argues one thing: for forty years every improvement to restaurant
 * software has been a better screen, and the people who actually cook and
 * carry have their hands full. Chotu is the first one that talks.
 *
 * It does NOT claim to be India's first, though the internal positioning doc
 * suggests it. That is a claim about a market we have not surveyed, and it is
 * the same class of assertion data/competitors.js exists to keep off this site.
 * "Nobody else has this" is unprovable; "your staff have their hands full" is
 * not, and it is the better argument anyway.
 *
 * Every claim about behaviour carries a state — see the note at the top of
 * data/chotu.js — because most of this is built and not yet switched on.
 */
export const metadata = {
  // No "| RestroBomb" — the root layout's title template appends it.
  title: 'Chotu — The Restaurant Software You Talk To',
  description:
    'Say “Suno Chotu” and he takes the order. Then he speaks first — into your chef’s ear, by name, and keeps asking until somebody answers. Hear the real voice.',
  alternates: { canonical: 'https://restrobomb.com/chotu' },
  openGraph: {
    title: 'Chotu — the restaurant software you talk to',
    description:
      'He takes the order, asks the kitchen himself, and never goes quiet. One ticket from the floor to the tandoor and back, in his real voice.',
    url: 'https://restrobomb.com/chotu',
    type: 'website',
    siteName: 'RestroBomb',
    locale: 'en_IN',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Chotu — the restaurant software you talk to',
    description: 'He takes the order, asks the kitchen himself, and never goes quiet.',
  },
};

const STATE_RING = {
  live: 'border-[rgba(94,214,143,.35)]',
  built: 'border-[rgba(255,196,107,.35)]',
  design: 'border-glassline',
};
const STATE_DOT = {
  live: 'bg-[#5ed68f]',
  built: 'bg-acting',
  design: 'bg-low',
};

export default function ChotuPage() {
  const crumbs = breadcrumbSchema([
    { name: 'Home', url: '/' },
    { name: 'Chotu', url: '/chotu' },
  ]);

  return (
    <main className="relative bg-void text-hi">
      <StructuredData data={crumbs} />
      <StructuredData data={faqPageSchema(CHOTU_FAQS)} />
      <MeshBackdrop />
      <SiteNav />

      {/* ── Hero ── */}
      <section className="relative z-10 pt-14 pb-12 md:pt-20">
        <div className="mx-auto w-[min(1100px,92%)]">
          <Reveal>
            <div className="flex items-center gap-3">
              <CharChotu width={30} height={30} className="text-mesh-ember" />
              <span className="text-[11.5px] uppercase tracking-[.14em] text-low">Chotu</span>
            </div>
            <h1 className="mt-5 max-w-[19ch] text-[38px] font-semibold leading-[1.03] tracking-[-.036em] text-hi md:text-[62px]">
              Forty years of better screens.
              <span className="block text-mesh-ember">Your staff have their hands full.</span>
            </h1>
            <p className="mt-6 max-w-[58ch] text-[16px] leading-relaxed text-mid md:text-[17px]">
              Every improvement to restaurant software has been a better screen — bigger, faster,
              nicer to tap. Meanwhile the captain is carrying four plates and the chef has both
              hands in a tandoor. Chotu is the part that talks. You say{' '}
              <span className="text-hi">“Suno Chotu”</span> and he takes the order. Then he does the
              thing nothing else does: he speaks first.
            </p>
          </Reveal>

          <Reveal delay={120}>
            <div className="mt-9 flex flex-wrap gap-3">
              <a
                href="#tape"
                className="inline-flex rounded-full bg-gradient-to-b from-white to-[#e8e2ff] px-6 py-3 text-[14px] font-semibold text-[#170d2e] transition-opacity hover:opacity-90"
              >
                Hear a shift
              </a>
              <a
                href="/book-demo"
                data-track="chotu_demo"
                className="inline-flex rounded-full border border-glassline px-6 py-3 text-[14px] font-semibold text-hi transition-colors hover:border-ember/40"
              >
                Book a demo
              </a>
            </div>
          </Reveal>
        </div>
      </section>

      {/* ── Why two words ── */}
      <section className="relative z-10 border-t border-glassline py-14">
        <div className="mx-auto grid w-[min(1100px,92%)] gap-10 lg:grid-cols-[minmax(0,.85fr)_minmax(0,1.15fr)] lg:gap-16">
          <Reveal>
            <h2 className="text-[26px] font-semibold leading-[1.12] tracking-[-.032em] text-hi md:text-[32px]">
              Why “Suno Chotu”, and not just “Chotu”
            </h2>
          </Reveal>
          <Reveal delay={70}>
            <div className="space-y-4 text-[14.5px] leading-relaxed text-mid">
              <p>
                In half the kitchens in India, <span className="text-hi">chotu</span> is somebody’s
                actual name — the young one who runs errands, the person you shout for across a
                loud room. That is exactly why the name was chosen, and exactly why it could not
                be the wake word on its own: a bare “Chotu” collided with a real person being
                called, all shift.
              </p>
              <p>
                So it is two words. <span className="text-hi">Suno Chotu</span> — listen, Chotu.
                An imperative and a name, which is how you summon anyone across a kitchen anyway.
                It is also acoustically far easier to pick out of clatter than one short word, and
                it needs far fewer negatives to train.
              </p>
              <p>
                He hears it on the device. A 1.1 MB model, running on the phone in your apron,
                against a rolling one-second window. Nothing leaves the handset until it fires.
              </p>
            </div>
          </Reveal>
        </div>
      </section>

      {/* ── The tape ── */}
      <section id="tape" className="relative z-10 scroll-mt-24 border-t border-glassline py-14">
        <div className="mx-auto w-[min(1100px,92%)]">
          <Reveal>
            <SectionIntro
              eyebrow="One ticket"
              title="From the floor to the tandoor,"
              titleAccent="and back."
              sub="Dinner service, table 4. Two butter naan and a paneer tikka. Watch who gets spoken to, and when — that is the part no other voice feature does. Some of the lines you can hear in his real voice."
            />
          </Reveal>
          <Reveal delay={80}>
            <div className="mt-9"><ShiftTape /></div>
          </Reveal>
        </div>
      </section>

      {/* ── The rules ── */}
      <section className="relative z-10 border-t border-glassline py-14">
        <div className="mx-auto w-[min(1100px,92%)]">
          <Reveal>
            <h2 className="text-[26px] font-semibold leading-[1.12] tracking-[-.032em] text-hi md:text-[32px]">
              What he is not allowed to do
            </h2>
            <p className="mt-3 max-w-[62ch] text-[14px] leading-relaxed text-mid">
              A voice that can write to a bill is a voice that can ruin one. Every rule below is in
              the code because something went wrong in a real service, or because somebody worked
              out that it would.
            </p>
          </Reveal>
          <div className="mt-8 grid gap-x-12 gap-y-8 sm:grid-cols-2 lg:grid-cols-3">
            {RULES.map((r, i) => {
              const Glyph = ART[r.art];
              return (
                <Reveal key={r.title} delay={i * 50}>
                  {Glyph && <Glyph width={22} height={22} className="mb-3 text-mid" aria-hidden="true" />}
                  <h3 className="text-[14.5px] font-semibold tracking-[-.01em] text-hi">{r.title}</h3>
                  <p className="mt-1.5 text-[13.5px] leading-relaxed text-mid">{r.line}</p>
                </Reveal>
              );
            })}
          </div>
        </div>
      </section>

      {/* ── Hinglish ── */}
      <section className="relative z-10 border-t border-glassline py-14">
        <div className="mx-auto grid w-[min(1100px,92%)] gap-10 lg:grid-cols-[minmax(0,.85fr)_minmax(0,1.15fr)] lg:gap-16">
          <Reveal>
            <h2 className="text-[26px] font-semibold leading-[1.12] tracking-[-.032em] text-hi md:text-[32px]">
              Hinglish is the engineering, not the adjective
            </h2>
          </Reveal>
          <Reveal delay={70}>
            <div className="space-y-4 text-[14.5px] leading-relaxed text-mid">
              {HINGLISH.map((p) => <p key={p}>{p}</p>)}
            </div>
          </Reveal>
        </div>
      </section>

      {/* ── Where this actually is ── */}
      <section className="relative z-10 border-t border-glassline py-14">
        <div className="mx-auto w-[min(1100px,92%)]">
          <Reveal>
            <h2 className="text-[26px] font-semibold leading-[1.12] tracking-[-.032em] text-hi md:text-[32px]">
              Where this actually is
            </h2>
            <p className="mt-3 max-w-[62ch] text-[14px] leading-relaxed text-mid">
              A page like this normally blurs the line between what runs and what is planned. Here
              is the line, drawn. Ask us on a call and we will tell you what moved since.
            </p>
          </Reveal>
          <div className="mt-8 grid min-w-0 gap-4 md:grid-cols-3">
            {STATUS.map((s, i) => (
              <Reveal key={s.state} delay={i * 60}>
                <div className={`h-full min-w-0 rounded-2xl border p-5 ${STATE_RING[s.state]}`}>
                  <p className="flex items-center gap-2 text-[13px] font-semibold text-hi">
                    <span className={`h-2 w-2 shrink-0 rounded-full ${STATE_DOT[s.state]}`} aria-hidden="true" />
                    {s.title}
                  </p>
                  <ul className="mt-3.5 space-y-2">
                    {s.items.map((item) => (
                      <li key={item} className="text-[13px] leading-relaxed text-mid">{item}</li>
                    ))}
                  </ul>
                </div>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      <section className="relative z-10 border-t border-glassline py-14">
        <div className="mx-auto w-[min(820px,92%)]">
          <Reveal><h2 className="text-[26px] font-semibold leading-[1.12] tracking-[-.032em] text-hi md:text-[32px]">Questions people actually ask</h2></Reveal>
          <Reveal delay={70}><div className="mt-7"><Faq items={CHOTU_FAQS} /></div></Reveal>
        </div>
      </section>

      <section className="relative z-10 border-t border-glassline py-20">
        <div className="mx-auto w-[min(680px,93%)]">
          <Reveal>
            <div className="mb-10 text-center">
              <h2 className="text-[30px] font-semibold leading-[1.1] tracking-[-.032em] text-hi md:text-[38px]">
                Take an order without touching anything.
              </h2>
              <p className="mt-4 text-[15px] text-mid">
                Fifteen minutes. We put your menu in, you say it out loud, and you watch the ticket
                reach the kitchen.
              </p>
            </div>
          </Reveal>
          <GlassPanel className="p-6 md:p-8"><DemoForm sourcePage="chotu" /></GlassPanel>
        </div>
      </section>

      <SiteFooter />
      <StickyDemoBar sourcePage="chotu" />
    </main>
  );
}
