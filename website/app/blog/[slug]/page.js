import { BLOG_POSTS } from '@/data/blog/posts';
import BlogLayout from '@/components/BlogLayout';

export function generateStaticParams() {
  return Object.keys(BLOG_POSTS).map((slug) => ({ slug }));
}

export async function generateMetadata({ params }) {
  const { slug } = await params;
  const post = BLOG_POSTS[slug];
  if (!post) return {};
  const url = `https://restrobomb.com/blog/${slug}`;
  return {
    title: post.metaTitle,
    description: post.metaDescription,
    alternates: { canonical: url },
    openGraph: {
      title: post.metaTitle,
      description: post.metaDescription,
      url,
      type: 'article',
      siteName: 'RestroBomb',
      locale: 'en_IN',
      publishedTime: post.date,
    },
    twitter: {
      card: 'summary_large_image',
      title: post.metaTitle,
      description: post.metaDescription,
    },
  };
}

export default async function BlogPost({ params }) {
  const { slug } = await params;
  const post = BLOG_POSTS[slug];
  if (!post) return <div>Post not found</div>;

  const { Content, ...postRest } = post;
  const enrichedPost = {
    ...postRest,
    description: post.metaDescription,
    dateISO: post.date,
  };

  return (
    <BlogLayout post={enrichedPost}>
      <Content />
    </BlogLayout>
  );
}
