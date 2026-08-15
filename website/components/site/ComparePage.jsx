import SiteNav from './Nav';
import SiteFooter from './Footer';
import StickyDemoBar from './StickyDemoBar';
import MeshBackdrop from './MeshBackdrop';
import Reveal from './Reveal';
import SectionIntro from './SectionIntro';
import Button from './Button';
import GlassPanel from './GlassPanel';
import DemoForm from './DemoForm';
import Faq from './Faq';
import StructuredData from '../StructuredData';
import { breadcrumbSchema, faqPageSchema } from '../../lib/seo/schema';

/**
 * A /vs/ page.
 *
 * The argument this layout is built to make is the one data/competitors.js
 * describes: we state what RestroBomb does, and beside it the question to put
 * to the other vendor. There is deliberately no column of assertions about
 * them, and no block of their bad reviews — a page that selects a stranger's
 * one-star review is making a claim about that company by the act of choosing
 * it, however verbatim the quote.
 *
 * That constraint turns out to be the better page anyway. "Here is what we do,
 * here is what to ask them" reads as confidence; a wall of someone else's
 * complaints reads as anxiety, and a buyer has to take it on trust either way.
 *
 * The comparison renders twice — a real <table> from `md` up and a stack of
 * cards below it. Not a responsive table: a two-column table at 360px either
 * overflows the document (which is invisible under mobile emulation — see
 * scripts/check-mobile.mjs) or squeezes both columns to five characters.
 */
export default function ComparePage({ page }) {
  const crumbs = breadcrumbSchema([
    { name: 'Home', url: '/' },
    { name: page.tagline, url: `/vs/${page.slug}` },
  ]);
  const faqSchema = page.faqs?.length ? faqPageSchema(page.faqs) : null;

  return (
    <main className="relative bg-void text-hi">
      <StructuredData data={crumbs} />
      {faqSchema && <StructuredData data={faqSchema} />}
      <MeshBackdrop />
      <SiteNav />

      <section className="relative z-10 pt-14 pb-10 md:pt-20">
        <div className="mx-auto w-[min(1100px,92%)]">
          <Reveal>
            <SectionIntro
              eyebrow={`Compared with ${page.name}`}
              title={<>{page.title} <span className="text-mesh-ember">{page.titleAccent}</span></>}
              sub={page.sub}
            />
          </Reveal>
          <Reveal delay={120}>
            <div className="mt-9 flex flex-wrap gap-3">
              <Button href="/book-demo" track={`vs_${page.slug}`}>Book a demo</Button>
              <Button href="/pricing" variant="ghost" track={`vs_${page.slug}_pricing`}>See our pricing</Button>
            </div>
          </Reveal>
        </div>
      </section>

      {/* ── The comparison ── */}
      <section className="relative z-10 border-t border-glassline py-14">
        <div className="mx-auto w-[min(1100px,92%)]">
          <Reveal>
            <h2 className="text-[26px] font-semibold leading-[1.12] tracking-[-.032em] text-hi md:text-[32px]">
              What we do, and what to ask {page.name}
            </h2>
            <p className="mt-3 max-w-[62ch] text-[14px] leading-relaxed text-mid">
              Every line on the left is something on this site you can go and check. We have not
              filled in a column for {page.name} — their pricing and their roadmap are theirs to
              state, not ours to characterise. So the right-hand column is the question instead.
              Ask us the same ones.
            </p>
          </Reveal>

          {/* Desktop: a real table, because this is tabular data. */}
          <Reveal delay={80}>
            <div className="mt-8 hidden overflow-hidden rounded-2xl border border-glassline md:block">
              <table className="w-full border-collapse text-left">
                <thead>
                  <tr className="bg-glass">
                    <th scope="col" className="w-[22%] px-5 py-3.5 text-[11.5px] font-semibold uppercase tracking-[.09em] text-low">The thing</th>
                    <th scope="col" className="w-[42%] px-5 py-3.5 text-[11.5px] font-semibold uppercase tracking-[.09em] text-low">What RestroBomb does</th>
                    <th scope="col" className="px-5 py-3.5 text-[11.5px] font-semibold uppercase tracking-[.09em] text-low">What to ask {page.name}</th>
                  </tr>
                </thead>
                <tbody>
                  {page.rows.map((r) => (
                    <tr key={r.feature} className="border-t border-glassline align-top">
                      <th scope="row" className="px-5 py-4 text-[13.5px] font-semibold text-hi">{r.feature}</th>
                      <td className="px-5 py-4 text-[13.5px] leading-relaxed text-mid">{r.restrobomb}</td>
                      <td className="px-5 py-4 text-[13.5px] leading-relaxed text-low">{r.ask}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Reveal>

          {/* Phone: the same rows as cards. min-w-0 because a grid item's
              default min-width is auto and long cells push the document wider
              than the screen. */}
          <ul className="mt-7 grid min-w-0 gap-3 md:hidden">
            {page.rows.map((r) => (
              <Reveal key={r.feature}>
                <li className="min-w-0 rounded-2xl border border-glassline p-4">
                  <p className="text-[13px] font-semibold text-hi">{r.feature}</p>
                  <p className="mt-2 text-[13px] leading-relaxed text-mid">{r.restrobomb}</p>
                  <p className="mt-3 border-t border-glassline pt-3 text-[12.5px] leading-relaxed text-low">
                    <span className="font-semibold text-mid">Ask {page.name}: </span>{r.ask}
                  </p>
                </li>
              </Reveal>
            ))}
          </ul>
        </div>
      </section>

      {/* ── Why people move ── */}
      <section className="relative z-10 border-t border-glassline py-14">
        <div className="mx-auto w-[min(1100px,92%)]">
          <Reveal>
            <h2 className="text-[26px] font-semibold leading-[1.12] tracking-[-.032em] text-hi md:text-[32px]">{page.whyTitle}</h2>
          </Reveal>
          <div className="mt-8 grid gap-x-12 gap-y-8 sm:grid-cols-2">
            {page.why.map((w, i) => (
              <Reveal key={w.title} delay={i * 60}>
                <h3 className="text-[14.5px] font-semibold tracking-[-.01em] text-hi">{w.title}</h3>
                <p className="mt-1.5 max-w-[54ch] text-[13.5px] leading-relaxed text-mid">{w.description}</p>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      {/* ── Moving over ── */}
      <section className="relative z-10 border-t border-glassline py-14">
        <div className="mx-auto grid w-[min(1100px,92%)] gap-10 lg:grid-cols-[minmax(0,.8fr)_minmax(0,1.2fr)] lg:gap-16">
          <Reveal>
            <h2 className="text-[26px] font-semibold leading-[1.12] tracking-[-.032em] text-hi md:text-[32px]">Moving over</h2>
            <p className="mt-3 text-[13.5px] leading-relaxed text-mid">{page.migrationNote}</p>
          </Reveal>
          <Reveal delay={70}>
            <ol className="space-y-5">
              {page.migration.map((step, i) => (
                <li key={step} className="flex gap-4">
                  <span className="mt-0.5 w-5 shrink-0 font-mono text-[12px] tabular-nums text-low">{String(i + 1).padStart(2, '0')}</span>
                  <span className="max-w-[54ch] text-[13.5px] leading-relaxed text-mid">{step}</span>
                </li>
              ))}
            </ol>
          </Reveal>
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
          <GlassPanel className="p-6 md:p-8"><DemoForm sourcePage={`vs_${page.slug}`} /></GlassPanel>
        </div>
      </section>

      <SiteFooter />
      <StickyDemoBar sourcePage={`vs_${page.slug}`} />
    </main>
  );
}
