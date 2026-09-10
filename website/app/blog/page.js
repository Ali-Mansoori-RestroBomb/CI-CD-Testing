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

const BLOG_URL = 'https://restrobomb.com/blog';

export const metadata = {
  // No "| RestroBomb" — the root layout template appends it.
  title: 'Writing — Restaurant Operations, From People Who Run the Software',
  description:
    'Notes on running an Indian cafe or restaurant: QR ordering, the kitchen pass, inventory that counts itself, and what the numbers are actually telling you.',
  alternates: { canonical: BLOG_URL },
  openGraph: {
    title: 'RestroBomb — writing on restaurant operations',
    description:
      'Notes on running an Indian cafe or restaurant: QR ordering, the kitchen pass, inventory, and reading your own numbers.',
    url: BLOG_URL,
    type: 'website',
    siteName: 'RestroBomb',
    locale: 'en_IN',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'RestroBomb — writing on restaurant operations',
    description: 'Notes on running an Indian cafe or restaurant.',
  },
};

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

  return (
    <main className="relative bg-void text-hi">
      <StructuredData data={breadcrumbs} />
      <MeshBackdrop />
      <SiteNav />

      <section className="relative z-10 pt-14 pb-10 md:pt-20">
        <div className="mx-auto w-[min(1100px,92%)]">
          <Reveal>
            <SectionIntro
              eyebrow="Writing"
              title={<>How the job actually <span className="text-mesh-ember">gets done.</span></>}
              sub="Notes on running the floor, the pass and the store — written against the same product the rest of this site shows you."
            />
          </Reveal>
        </div>
      </section>

      <section className="relative z-10 pb-20">
        <div className="mx-auto w-[min(1100px,92%)]">
          <BlogIndex posts={posts} />
        </div>
      </section>

      <SiteFooter />
      <StickyDemoBar sourcePage="blog" />
    </main>
  );
}
