import { BLOG_POSTS } from '../../../data/blog/posts';
import PostPage from '../../../components/site/PostPage';

const published = Object.values(BLOG_POSTS).filter((p) => !p.draft);

export function generateStaticParams() {
  return published.map((p) => ({ slug: p.slug }));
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
    twitter: { card: 'summary_large_image', title: post.metaTitle, description: post.metaDescription },
  };
}

export default async function BlogPost({ params }) {
  const { slug } = await params;
  const post = BLOG_POSTS[slug];
  if (!post) return null;

  const { Content, ...rest } = post;

  // Only ever link on to something that is actually published — a related
  // link to a drafted post is a 404 in the middle of an article.
  const related = (post.relatedSlugs || [])
    .map((s) => BLOG_POSTS[s])
    .filter((p) => p && !p.draft)
    .map(({ slug: s, title, category }) => ({ slug: s, title, category }));

  return (
    <PostPage post={{ ...rest, description: post.metaDescription }} related={related}>
      <Content />
    </PostPage>
  );
}
