import SiteNav from './Nav';
import SiteFooter from './Footer';
import StickyDemoBar from './StickyDemoBar';
import MeshBackdrop from './MeshBackdrop';
import Reveal from './Reveal';
import SectionIntro from './SectionIntro';
import Button from './Button';
import GlassPanel from './GlassPanel';
import DemoForm from './DemoForm';
import FrameSequence from './FrameSequence';
// The platform pages' journeys are still code (they are not in wave 1); the
// homepage passes its own from its CMS content. FrameSequence no longer
// reaches for them itself, so without this /features/qr-ordering would lose
// the journey it renders beside its "guest" frames.
import { JOURNEYS } from '../../data/journeys';
import FrameTabs from './FrameTabs';
import Faq from './Faq';
import { ART } from './illustrations';
import StructuredData from '../StructuredData';
import { breadcrumbSchema, faqPageSchema } from '../../lib/seo/schema';

/**
 * The shared shape of a Platform page.
 *
 * One layout for all four so they argue the same way and a fix lands on all of
 * them: hero with real frames, what it actually does, what it takes to run,
 * the adjacent thing, questions, demo. A page supplies either a `sequence`
 * (a journey, auto-advancing) or `tabs` (alternatives, waiting for a click) —
 * never both, because those are different claims about the screens.
 */
export default function PlatformPage({ page }) {
  const crumbs = breadcrumbSchema([
    { name: 'Home', url: '/' },
    { name: page.breadcrumb, url: `/features/${page.slug}` },
  ]);
  const faqSchema = page.faqs?.length ? faqPageSchema(page.faqs) : null;

  return (
    /* No overflow-hidden on <main> — it would become the sticky header's
       containing scroller and the nav would stop pinning. */
    <main className="relative bg-void text-hi">
      <StructuredData data={crumbs} />
      {faqSchema && <StructuredData data={faqSchema} />}
      <MeshBackdrop />
      <SiteNav />

      <section className="relative z-10 pt-14 pb-12 md:pt-20">
        <div className="mx-auto w-[min(1100px,92%)]">
          {page.sequence ? (
            <Reveal>
              <FrameSequence
                sequence={page.sequence.id}
                shape={page.sequence.shape}
                mobileSequence={page.sequence.mobile}
                journeys={JOURNEYS}
                intro={
                  <SectionIntro
                    eyebrow={page.eyebrow}
                    title={<>{page.title} <span className="text-mesh-ember">{page.titleAccent}</span></>}
                    sub={page.sub}
                    note={page.note}
                  />
                }
              />
            </Reveal>
          ) : (
            <>
              <Reveal>
                <SectionIntro
                  eyebrow={page.eyebrow}
                  title={<>{page.title} <span className="text-mesh-ember">{page.titleAccent}</span></>}
                  sub={page.sub}
                  note={page.note}
                />
              </Reveal>
              <Reveal delay={80}>
                <div className="mt-8"><FrameTabs tabs={page.tabs} /></div>
              </Reveal>
            </>
          )}

          <Reveal delay={140}>
            <div className="mt-9 flex flex-wrap gap-3">
              <Button href="/book-demo" track={`platform_${page.slug}`}>Book a demo</Button>
              <Button href="/pricing" variant="ghost" track={`platform_${page.slug}_pricing`}>What it costs</Button>
            </div>
          </Reveal>
        </div>
      </section>

      <section className="relative z-10 border-t border-glassline py-14">
        <div className="mx-auto w-[min(1100px,92%)]">
          <Reveal><h2 className="text-[26px] font-semibold leading-[1.12] tracking-[-.032em] text-hi md:text-[32px]">{page.proofTitle}</h2></Reveal>
          <div className="mt-8 grid gap-x-12 gap-y-8 sm:grid-cols-2 lg:grid-cols-3">
            {page.proof.map((p, i) => {
              const Glyph = ART[p.art];
              return (
                <Reveal key={p.title} delay={i * 50}>
                  {/* The glyph takes its weight from the text and tints one
                      element ember, so six of them read as a set rather than
                      six competing marks. */}
                  {Glyph && <Glyph width={22} height={22} className="mb-3 text-mid" aria-hidden="true" />}
                  <h3 className="text-[14.5px] font-semibold tracking-[-.01em] text-hi">{p.title}</h3>
                  <p className="mt-1.5 text-[13.5px] leading-relaxed text-mid">{p.line}</p>
                </Reveal>
              );
            })}
          </div>
        </div>
      </section>

      <section className="relative z-10 border-t border-glassline py-14">
        <div className="mx-auto grid w-[min(1100px,92%)] gap-10 lg:grid-cols-[minmax(0,.8fr)_minmax(0,1.2fr)] lg:gap-16">
          <Reveal><h2 className="text-[26px] font-semibold leading-[1.12] tracking-[-.032em] text-hi md:text-[32px]">{page.howTitle}</h2></Reveal>
          <Reveal delay={70}>
            <ol className="space-y-5">
              {page.how.map((s, i) => (
                <li key={s.title} className="flex gap-4">
                  <span className="mt-0.5 w-5 shrink-0 font-mono text-[12px] tabular-nums text-low">{String(i + 1).padStart(2, '0')}</span>
                  <span>
                    <span className="block text-[14.5px] font-semibold tracking-[-.01em] text-hi">{s.title}</span>
                    <span className="mt-1 block max-w-[54ch] text-[13.5px] leading-relaxed text-mid">{s.line}</span>
                  </span>
                </li>
              ))}
            </ol>
          </Reveal>
        </div>
      </section>

      <section className="relative z-10 border-t border-glassline py-14">
        <div className="mx-auto w-[min(1100px,92%)]">
          <Reveal><h2 className="text-[26px] font-semibold leading-[1.12] tracking-[-.032em] text-hi md:text-[32px]">{page.alsoTitle}</h2></Reveal>
          {/* Illustrated where the data supplies art — the four channels are
              four scenes worth drawing. Without art it stays a plain list,
              which is right for a page whose "also" is a set of ideas rather
              than a set of places. */}
          <dl className={`mt-7 grid gap-x-8 gap-y-7 ${page.also.some((a) => ART[a.art]) ? 'sm:grid-cols-2 lg:grid-cols-4' : 'sm:grid-cols-2 lg:gap-x-12'}`}>
            {page.also.map((a) => {
              const Art = ART[a.art];
              return (
                <Reveal key={a.name}>
                  <div className={Art ? 'rb-bento-card h-full rounded-2xl border border-glassline p-5' : 'border-t border-glassline pt-4'}>
                    {Art && (
                      <Art width={56} height={56} className="mb-4 text-mid" aria-hidden="true" />
                    )}
                    <dt className="text-[14px] font-semibold text-hi">{a.name}</dt>
                    <dd className="mt-1.5 text-[13px] leading-relaxed text-mid">{a.line}</dd>
                  </div>
                </Reveal>
              );
            })}
          </dl>
        </div>
      </section>

      <section className="relative z-10 border-t border-glassline py-14">
        <div className="mx-auto w-[min(820px,92%)]">
          <Reveal><h2 className="text-[26px] font-semibold leading-[1.12] tracking-[-.032em] text-hi md:text-[32px]">Questions people actually ask</h2></Reveal>
          <Reveal delay={70}><div className="mt-7"><Faq items={page.faqs} /></div></Reveal>
        </div>
      </section>

      <section className="relative z-10 border-t border-glassline py-20">
        <div className="mx-auto w-[min(680px,93%)]">
          <Reveal>
            <div className="mb-10 text-center">
              <h2 className="text-[30px] font-semibold leading-[1.1] tracking-[-.032em] text-hi md:text-[38px]">{page.close.title}</h2>
              <p className="mt-4 text-[15px] text-mid">{page.close.sub}</p>
            </div>
          </Reveal>
          <GlassPanel className="p-6 md:p-8"><DemoForm sourcePage={`platform_${page.slug}`} /></GlassPanel>
        </div>
      </section>

      <SiteFooter />
      <StickyDemoBar sourcePage={`platform_${page.slug}`} />
    </main>
  );
}
