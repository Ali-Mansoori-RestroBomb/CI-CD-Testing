import SiteNav from './Nav';
import SiteFooter from './Footer';
import MeshBackdrop from './MeshBackdrop';
import Reveal from './Reveal';
import StructuredData from '../StructuredData';
import { breadcrumbSchema } from '../../lib/seo/schema';
import { LEGAL_UPDATED } from '../../data/legal';

/**
 * The privacy policy and the terms, on one layout.
 *
 * No sticky demo bar and no lead form. Somebody reading the privacy policy is
 * checking whether to trust us; a booking prompt sliding up over the paragraph
 * about what we do with their customers' phone numbers answers the question
 * for them, and not the way we would like.
 *
 * The section list doubles as the page's contents — legal text is read by
 * jumping to the clause you came for, not from the top.
 */
export default function LegalPage({ page }) {
  const crumbs = breadcrumbSchema([
    { name: 'Home', url: '/' },
    { name: page.title, url: `/${page.slug}` },
  ]);

  const id = (h) => h.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const updated = new Date(`${LEGAL_UPDATED}T00:00:00Z`).toLocaleDateString('en-IN', {
    day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
  });

  return (
    <main className="relative bg-void text-hi">
      <StructuredData data={crumbs} />
      <MeshBackdrop />
      <SiteNav />

      <section className="relative z-10 pt-14 pb-10 md:pt-20">
        <div className="mx-auto w-[min(880px,92%)]">
          <Reveal>
            <p className="text-[11.5px] uppercase tracking-[.12em] text-low">RestroBomb</p>
            <h1 className="mt-3 text-[34px] font-semibold leading-[1.05] tracking-[-.034em] text-hi md:text-[46px]">
              {page.title}
            </h1>
            <p className="mt-5 max-w-[62ch] text-[15.5px] leading-relaxed text-mid">{page.intro}</p>
            <p className="mt-5 text-[12.5px] text-low">
              Last updated <time dateTime={LEGAL_UPDATED}>{updated}</time>
            </p>
          </Reveal>

          <Reveal delay={90}>
            <nav aria-label="Contents" className="mt-9 border-t border-glassline pt-7">
              <ol className="grid gap-x-10 gap-y-2 sm:grid-cols-2">
                {page.sections.map((s, i) => (
                  <li key={s.h} className="flex gap-3 text-[13.5px]">
                    <span className="w-5 shrink-0 font-mono text-[11.5px] tabular-nums text-low">
                      {String(i + 1).padStart(2, '0')}
                    </span>
                    <a href={`#${id(s.h)}`} className="text-mid transition-colors hover:text-hi">{s.h}</a>
                  </li>
                ))}
              </ol>
            </nav>
          </Reveal>
        </div>
      </section>

      <div className="relative z-10 pb-20">
        <div className="mx-auto w-[min(880px,92%)]">
          {page.sections.map((s, i) => (
            <section key={s.h} id={id(s.h)} className="scroll-mt-28 border-t border-glassline py-10">
              <div className="grid gap-6 md:grid-cols-[minmax(0,.65fr)_minmax(0,1.35fr)] md:gap-12">
                <h2 className="flex gap-3 text-[17px] font-semibold leading-[1.25] tracking-[-.018em] text-hi">
                  <span className="mt-[3px] w-5 shrink-0 font-mono text-[11.5px] tabular-nums font-normal text-low">
                    {String(i + 1).padStart(2, '0')}
                  </span>
                  {s.h}
                </h2>
                <div className="space-y-4">
                  {s.p.map((para) => (
                    <p key={para} className="max-w-[62ch] text-[14.5px] leading-relaxed text-mid">{para}</p>
                  ))}
                </div>
              </div>
            </section>
          ))}
        </div>
      </div>

      <SiteFooter />
    </main>
  );
}
