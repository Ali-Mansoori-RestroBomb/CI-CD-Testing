import { BLOG_POSTS } from '@/data/blog/posts';
import BlogIndex from './BlogIndex';
import StructuredData from '@/components/StructuredData';
import { breadcrumbSchema } from '@/lib/seo/schema';

const BLOG_URL = 'https://restrobomb.com/blog';

export const metadata = {
  title: 'RestroBomb Blog — Restaurant Tech Tips & Guides for India',
  description:
    'Practical restaurant technology guides for Indian café and restaurant owners: QR ordering, KDS, AI upselling, inventory, Swiggy/Zomato sync and POS comparisons.',
  alternates: { canonical: BLOG_URL },
  openGraph: {
    title: 'RestroBomb Blog — Restaurant Technology Tips & Guides',
    description:
      'Restaurant technology guides, POS comparisons, and growth tips for Indian cafe and restaurant owners.',
    url: BLOG_URL,
    type: 'website',
    siteName: 'RestroBomb',
    locale: 'en_IN',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'RestroBomb Blog — Restaurant Technology Tips & Guides',
    description:
      'Restaurant technology guides, POS comparisons, and growth tips for Indian cafe and restaurant owners.',
  },
};

// Strip Content (function) before passing to Client Component — functions can't be serialized
const posts = Object.values(BLOG_POSTS).map(({ Content, ...rest }) => ({
  ...rest,
  description: rest.metaDescription,
}));

const breadcrumbs = breadcrumbSchema([
  { name: 'Home', url: '/' },
  { name: 'Blog', url: '/blog' },
]);

export default function BlogPage() {
  return (
    <>
      <StructuredData data={breadcrumbs} />
      <BlogIndex posts={posts} />
    </>
  );
}
