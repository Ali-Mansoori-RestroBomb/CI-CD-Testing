import { BLOG_POSTS } from '@/data/blog/posts';
import BlogIndex from './BlogIndex';

export const metadata = {
  title:
    'RestroBomb Blog — Restaurant Technology Tips & Guides for Indian Restaurants',
  description:
    'Restaurant technology guides, POS comparisons, and growth tips for Indian cafe and restaurant owners. QR ordering, KDS, AI upselling, and more.',
  openGraph: {
    title: 'RestroBomb Blog — Restaurant Technology Tips & Guides',
    description:
      'Restaurant technology guides, POS comparisons, and growth tips for Indian cafe and restaurant owners.',
    type: 'website',
  },
};

// Strip Content (function) before passing to Client Component — functions can't be serialized
const posts = Object.values(BLOG_POSTS).map(({ Content, ...rest }) => ({
  ...rest,
  description: rest.metaDescription,
}));

export default function BlogPage() {
  return <BlogIndex posts={posts} />;
}
