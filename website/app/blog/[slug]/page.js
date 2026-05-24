import { BLOG_POSTS } from '@/data/blog/posts';
import BlogLayout from '@/components/BlogLayout';

export function generateStaticParams() {
  return Object.keys(BLOG_POSTS).map((slug) => ({ slug }));
}

export async function generateMetadata({ params }) {
  const { slug } = await params;
  const post = BLOG_POSTS[slug];
  if (!post) return {};
  return {
    title: post.metaTitle,
    description: post.metaDescription,
    openGraph: {
      title: post.metaTitle,
      description: post.metaDescription,
      type: 'article',
    },
  };
}

export default async function BlogPost({ params }) {
  const { slug } = await params;
  const post = BLOG_POSTS[slug];
  if (!post) return <div>Post not found</div>;

  const enrichedPost = {
    ...post,
    description: post.metaDescription,
    dateISO: post.date,
  };

  return (
    <BlogLayout post={enrichedPost}>
      <post.Content />
    </BlogLayout>
  );
}
