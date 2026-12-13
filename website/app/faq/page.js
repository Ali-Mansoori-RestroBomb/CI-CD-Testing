import SiteNav from '../../components/site/Nav';
import SiteFooter from '../../components/site/Footer';
import StickyDemoBar from '../../components/site/StickyDemoBar';
import MeshBackdrop from '../../components/site/MeshBackdrop';
import Reveal from '../../components/site/Reveal';
import SectionIntro from '../../components/site/SectionIntro';
import GlassPanel from '../../components/site/GlassPanel';
import DemoForm from '../../components/site/DemoForm';
import Faq from '../../components/site/Faq';
import StructuredData from '../../components/StructuredData';
import { getPage } from '../../lib/content.js';
import { breadcrumbSchema, faqPageSchema } from '../../lib/seo/schema';
import { pageMetadata } from '../../lib/seo/meta.js';
//
export const generateMetadata = () => pageMetadata('/faq');

export default function FaqPage() {
  const page = getPage('/faq');
  const all = page.categories.flatMap((c) => c.questions);
  const crumbs = breadcrumbSchema([
    { name: 'Home', url: '/' },
    { name: 'Questions', url: '/faq' },
  ]);

  return (
    <main className="relative bg-void text-hi">
      <StructuredData data={crumbs} />
      <StructuredData data={faqPageSchema(all)} />
      <MeshBackdrop />
      <SiteNav />

      <section className="relative z-10 pt-14 pb-10 md:pt-20">
        <div className="mx-auto w-[min(1100px,92%)]">
          <Reveal>
            <SectionIntro {...page.hero} />
          </Reveal>

          {/* Jump links rather than an accordion of accordions — five sections
              on one page is a scroll, not a navigation problem. */}
          <Reveal delay={90}>
            <nav aria-label="Sections" className="mt-9 flex flex-wrap gap-2">
              {page.categories.map((c) => (
                <a
                  key={c.id}
                  href={`#${c.id}`}
                  className="rounded-full border border-glassline px-3.5 py-1.5 text-[12.5px] text-mid transition-colors hover:text-hi"
                >
                  {c.title}
                </a>
              ))}
            </nav>
          </Reveal>
        </div>
      </section>

      {page.categories.map((c) => (
        <section key={c.id} id={c.id} className="relative z-10 scroll-mt-28 border-t border-glassline py-14">
          <div className="mx-auto grid w-[min(1100px,92%)] gap-8 lg:grid-cols-[minmax(0,.55fr)_minmax(0,1.45fr)] lg:gap-16">
            <Reveal>
              <h2 className="text-[24px] font-semibold leading-[1.12] tracking-[-.03em] text-hi md:text-[30px]">{c.title}</h2>
            </Reveal>
            <Reveal delay={60}>
              <Faq items={c.questions} />
            </Reveal>
          </div>
        </section>
      ))}

      <section className="relative z-10 border-t border-glassline py-20">
        <div className="mx-auto w-[min(680px,93%)]">
          <Reveal>
            <div className="mb-10 text-center">
              <h2 className="text-[30px] font-semibold leading-[1.1] tracking-[-.032em] text-hi md:text-[38px]">{page.closing.title}</h2>
              <p className="mt-4 text-[15px] text-mid">{page.closing.sub}</p>
            </div>
          </Reveal>
          <GlassPanel className="p-6 md:p-8"><DemoForm sourcePage="faq" /></GlassPanel>
        </div>
      </section>

      <SiteFooter />
      <StickyDemoBar sourcePage="faq" />
    </main>
  );
}
