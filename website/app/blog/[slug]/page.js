import { MDXRemote } from 'next-mdx-remote/rsc';
import remarkGfm from 'remark-gfm';
import PostPage from '../../../components/site/PostPage';
import { mdxComponents } from '../../../components/site/mdx-components';
import { fetchPublishedPosts, fetchPostBySlug } from '../../../lib/cms';

export async function generateStaticParams() {
  const posts = await fetchPublishedPosts();
  return posts.map((p) => ({ slug: p.slug }));
}

export async function generateMetadata({ params }) {
  const { slug } = await params;
  const post = await fetchPostBySlug(slug);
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
  const posts = await fetchPublishedPosts();
  const post = posts.find((p) => p.slug === slug);
  if (!post) return null;

  // assertPublishable no longer throws on a dangling related link (a CMS
  // unpublish or slug rename can leave another live post pointing at a slug
  // that's gone, and neither action revalidates that other post — see
  // task-11-addendum.md §4). So this filter is the actual guard against a
  // 404 mid-article, not a backstop behind one.
  const bySlug = new Map(posts.map((p) => [p.slug, p]));
  const related = (post.relatedSlugs || [])
    .map((s) => bySlug.get(s))
    .filter(Boolean)
    .map(({ slug: s, title, category }) => ({ slug: s, title, category }));

  return (
    <PostPage post={post} related={related}>
      <div className="rb-prose">
        <MDXRemote source={post.body} components={mdxComponents} options={MDX_OPTIONS} />
      </div>
    </PostPage>
  );
}

/*
 * remark-gfm gives posts real tables (styled by mdx-components' table/th/td),
 * which the spec promises; without it they render as raw pipes. The server
 * compiles with the same plugin at publish (blogPolicy.mdxCompileError), so
 * both sides agree on what parses.
 *
 * Only `mdxOptions` is set. next-mdx-remote 6 defaults `blockJS` and
 * `blockDangerousJS` to true when they are absent, which is what strips MDX
 * JavaScript expressions from post bodies. Never set either to false here —
 * lib/blog.test.js checks for it.
 */
const MDX_OPTIONS = { mdxOptions: { remarkPlugins: [remarkGfm] } };
