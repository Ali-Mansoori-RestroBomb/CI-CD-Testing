'use client';

import InnerPageLayout from '@/components/InnerPageLayout';
import StructuredData from '@/components/StructuredData';
import ScrollReveal from '@/components/ui/ScrollReveal';
import Button from '@/components/ui/Button';
import BlogCard from '@/components/BlogCard';
import { BLOG_POSTS } from '@/data/blog/posts';

export default function BlogLayout({ post, children }) {
  /* ---------- structured data ---------- */
  const articleSchema = {
    '@context': 'https://schema.org',
    '@type': 'Article',
    headline: post.title,
    description: post.metaDescription,
    datePublished: post.dateISO,
    dateModified: post.dateISO,
    author: {
      '@type': 'Organization',
      name: 'RestroBomb',
      url: 'https://restrobomb.com',
    },
    publisher: {
      '@type': 'Organization',
      name: 'RestroBomb',
      logo: {
        '@type': 'ImageObject',
        url: 'https://restrobomb.com/logo-wordmark.svg',
      },
    },
    mainEntityOfPage: {
      '@type': 'WebPage',
      '@id': `https://restrobomb.com/blog/${post.slug}`,
    },
  };

  /* ---------- related posts ---------- */
  const relatedPosts = (post.relatedSlugs || [])
    .map((s) => BLOG_POSTS[s])
    .filter(Boolean)
    .slice(0, 3);

  /* If no explicit relatedSlugs, pick posts from the same category */
  const fallbackRelated =
    relatedPosts.length > 0
      ? relatedPosts
      : Object.values(BLOG_POSTS)
          .filter((p) => p.slug !== post.slug && p.category === post.category)
          .slice(0, 3);

  const related = relatedPosts.length > 0 ? relatedPosts : fallbackRelated;

  return (
    <InnerPageLayout
      breadcrumbs={[{ label: 'Blog', href: '/blog' }, { label: post.title }]}
    >
      <StructuredData data={articleSchema} />

      {/* ---- Article Header ---- */}
      <header className="bg-white pt-12 pb-8 sm:pt-16 sm:pb-12">
        <div className="mx-auto max-w-3xl px-5 sm:px-6">
          <ScrollReveal>
            <div className="mb-4 flex flex-wrap items-center gap-3 text-sm text-gray-500">
              <span className="rounded-full border border-primary-600/30 bg-primary-50 px-3 py-0.5 text-xs font-medium text-primary-600">
                {post.category}
              </span>
              <span>{post.readTime}</span>
              <span>&middot;</span>
              <time dateTime={post.dateISO}>{post.date}</time>
            </div>

            <h1 className="text-3xl font-bold leading-tight text-gray-900 sm:text-4xl lg:text-5xl">
              {post.title}
            </h1>

            {post.description && (
              <p className="mt-4 text-lg leading-relaxed text-gray-500">
                {post.description}
              </p>
            )}
          </ScrollReveal>
        </div>
      </header>

      {/* ---- Article Body ---- */}
      <article className="bg-white pb-16">
        <div className="mx-auto max-w-3xl px-5 sm:px-6">
          <ScrollReveal delay={0.1}>
            <div className="prose prose-lg max-w-none prose-headings:font-semibold prose-headings:text-gray-900 prose-p:text-gray-700 prose-a:text-primary-600 prose-a:no-underline hover:prose-a:underline prose-strong:text-gray-900 prose-li:text-gray-700 prose-blockquote:border-primary-600 prose-blockquote:text-gray-600">
              {children}
            </div>
          </ScrollReveal>
        </div>
      </article>

      {/* ---- CTA ---- */}
      <section className="border-t border-surface-border bg-surface-raised py-16 sm:py-20">
        <div className="mx-auto max-w-3xl px-5 text-center sm:px-6">
          <ScrollReveal>
            <h2 className="text-2xl font-bold text-text-primary sm:text-3xl">
              Ready to modernise your restaurant?
            </h2>
            <p className="mt-3 text-text-tertiary">
              QR ordering, kitchen display, AI upselling &mdash; everything you
              need, starting free.
            </p>
            <div className="mt-8">
              <Button href="/#lead-form">Try RestroBomb Free</Button>
            </div>
          </ScrollReveal>
        </div>
      </section>

      {/* ---- Related Posts ---- */}
      {related.length > 0 && (
        <section className="border-t border-gray-200 bg-[var(--color-surface)] py-16 sm:py-20">
          <div className="mx-auto max-w-6xl px-5 sm:px-6">
            <ScrollReveal>
              <h2 className="mb-10 text-center text-2xl font-bold text-gray-900 sm:text-3xl">
                Related Posts
              </h2>
            </ScrollReveal>

            <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
              {related.map((r, i) => (
                <ScrollReveal key={r.slug} delay={i * 0.1}>
                  <BlogCard
                    slug={r.slug}
                    title={r.title}
                    description={r.description}
                    date={r.date}
                    category={r.category}
                    readTime={r.readTime}
                  />
                </ScrollReveal>
              ))}
            </div>
          </div>
        </section>
      )}
    </InnerPageLayout>
  );
}
