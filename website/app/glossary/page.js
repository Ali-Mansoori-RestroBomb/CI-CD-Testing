import Link from 'next/link';
import SiteNav from '../../components/site/Nav';
import SiteFooter from '../../components/site/Footer';
import StickyDemoBar from '../../components/site/StickyDemoBar';
import MeshBackdrop from '../../components/site/MeshBackdrop';
import Reveal from '../../components/site/Reveal';
import SectionIntro from '../../components/site/SectionIntro';
import StructuredData from '../../components/StructuredData';
import { GLOSSARY } from '../../data/glossary';
import { definedTermSetSchema, breadcrumbSchema } from '../../lib/seo/schema';

export const metadata = {
  // No "| RestroBomb" — the root layout template appends it.
  title: 'Glossary — KOT, KDS, BOM, Par Level and the Rest',
  description:
    'Plain definitions of the terms restaurant software uses: KOT, KDS, POS, BOM, par level, food cost percentage, variance, AOV, table turnover and more.',
  alternates: { canonical: 'https://restrobomb.com/glossary' },
  openGraph: {
    title: 'Restaurant glossary — the words the software uses',
    description: 'Plain definitions of KOT, KDS, POS, BOM, par level, food cost percentage, variance and the rest.',
    url: 'https://restrobomb.com/glossary',
    type: 'website',
    siteName: 'RestroBomb',
    locale: 'en_IN',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Restaurant glossary — the words the software uses',
    description: 'Plain definitions of KOT, KDS, POS, BOM, par level and the rest.',
  },
};

/* Grouped by first letter, computed rather than declared: the old page hard-
   coded A-D / E-K / L-R / S-Z bands, which quietly went lopsided every time a
   term was added. */
function groups() {
  const byLetter = new Map();
  for (const t of [...GLOSSARY].sort((a, b) => a.term.localeCompare(b.term))) {
    const letter = t.term[0].toUpperCase();
    if (!byLetter.has(letter)) byLetter.set(letter, []);
    byLetter.get(letter).push(t);
  }
  return [...byLetter.entries()];
}

export default function GlossaryPage() {
  const sections = groups();
  const crumbs = breadcrumbSchema([
    { name: 'Home', url: '/' },
    { name: 'Glossary', url: '/glossary' },
  ]);
  const terms = definedTermSetSchema({
    name: 'RestroBomb restaurant glossary',
    description: 'Definitions of terms used in Indian restaurant operations and restaurant software.',
    terms: GLOSSARY.map((g) => ({ term: g.term, definition: g.definition, url: g.related })),
  });

  return (
    <main className="relative bg-void text-hi">
      <StructuredData data={crumbs} />
      <StructuredData data={terms} />
      <MeshBackdrop />
      <SiteNav />

      <section className="relative z-10 pt-14 pb-10 md:pt-20">
        <div className="mx-auto w-[min(1100px,92%)]">
          <Reveal>
            <SectionIntro
              eyebrow="Glossary"
              title={<>The words the software uses, <span className="text-mesh-ember">in plain ones.</span></>}
              sub="Every trade has its shorthand and restaurant software has more than most. Nothing here is a feature of ours — these are the industry terms, defined."
            />
          </Reveal>

          <Reveal delay={90}>
            <nav aria-label="Jump to letter" className="mt-9 flex flex-wrap gap-1.5">
              {sections.map(([letter]) => (
                <a
                  key={letter}
                  href={`#letter-${letter}`}
                  className="flex h-8 w-8 items-center justify-center rounded-full border border-glassline text-[12.5px] text-mid transition-colors hover:text-hi"
                >
                  {letter}
                </a>
              ))}
            </nav>
          </Reveal>
        </div>
      </section>

      {sections.map(([letter, items]) => (
        <section key={letter} id={`letter-${letter}`} className="relative z-10 scroll-mt-28 border-t border-glassline py-12">
          <div className="mx-auto grid w-[min(1100px,92%)] gap-8 lg:grid-cols-[minmax(0,.3fr)_minmax(0,1.7fr)] lg:gap-16">
            <h2 className="text-[28px] font-semibold leading-none tracking-[-.03em] text-low" aria-label={`Terms beginning with ${letter}`}>
              {letter}
            </h2>
            <dl className="grid min-w-0 gap-x-12 gap-y-8 sm:grid-cols-2">
              {items.map((t) => (
                <Reveal key={t.term}>
                  <div className="min-w-0">
                    <dt className="text-[14.5px] font-semibold tracking-[-.01em] text-hi">
                      {t.term}
                      {t.full && t.full !== t.term && (
                        <span className="ml-2 font-normal text-[12.5px] text-low">{t.full}</span>
                      )}
                    </dt>
                    <dd className="mt-1.5 text-[13.5px] leading-relaxed text-mid">
                      {t.definition}
                      {t.related && (
                        <>
                          {' '}
                          <Link href={t.related} className="text-mesh-ember underline decoration-transparent underline-offset-4 transition-colors hover:decoration-current">
                            See it working
                          </Link>
                        </>
                      )}
                    </dd>
                  </div>
                </Reveal>
              ))}
            </dl>
          </div>
        </section>
      ))}

      <SiteFooter />
      <StickyDemoBar sourcePage="glossary" />
    </main>
  );
}
