import { fetchPublishedPosts } from '../../lib/cms';
import BlogIndex from './BlogIndex';
import SiteNav from '../../components/site/Nav';
import SiteFooter from '../../components/site/Footer';
import StickyDemoBar from '../../components/site/StickyDemoBar';
import MeshBackdrop from '../../components/site/MeshBackdrop';
import Reveal from '../../components/site/Reveal';
import SectionIntro from '../../components/site/SectionIntro';
import StructuredData from '../../components/StructuredData';
import { breadcrumbSchema } from '../../lib/seo/schema';
import { pageMetadata } from '../../lib/seo/meta.js';
import { getPage } from '../../lib/content.js';
// CI-CD Trigger for CMS
export const generateMetadata = () => pageMetadata('/blog');

const breadcrumbs = breadcrumbSchema([
  { name: 'Home', url: '/' },
  { name: 'Writing', url: '/blog' },
]);

export default async function BlogPage() {
  // `Content` no longer exists — bodies are MDX strings — but the index still
  // has no use for them, so they are dropped here rather than shipped to a
  // client component that renders a list of titles.
  const all = await fetchPublishedPosts();
  const posts = all.map(({ body, ...rest }) => rest);
  const page = getPage('/blog');

  return (
    <main className="relative bg-void text-hi">
      <StructuredData data={breadcrumbs} />
      <MeshBackdrop />
      <SiteNav />

      <section className="relative z-10 pt-14 pb-10 md:pt-20">
        <div className="mx-auto w-[min(1100px,92%)]">
          <Reveal>
            <SectionIntro {...page.hero} />
          </Reveal>
        </div>
      </section>

      <section className="relative z-10 pb-20">
        <div className="mx-auto w-[min(1100px,92%)]">
          <BlogIndex posts={posts} emptyState={page.emptyState} />
        </div>
      </section>

      <SiteFooter />
      <StickyDemoBar sourcePage="blog" />
    </main>
  );
}
