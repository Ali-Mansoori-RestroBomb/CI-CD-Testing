import Link from 'next/link';
import SiteNav from './Nav';
import SiteFooter from './Footer';
import StickyDemoBar from './StickyDemoBar';
import MeshBackdrop from './MeshBackdrop';
import Reveal from './Reveal';
import GlassPanel from './GlassPanel';
import DemoForm from './DemoForm';
import StructuredData from '../StructuredData';
import { breadcrumbSchema } from '../../lib/seo/schema';

/**
 * One post.
 *
 * The article body is MDX fetched from the CMS at build time
 * (`lib/cms.js#fetchPublishedPosts`) and rendered through `MDXRemote` with
 * the component palette in `mdx-components.jsx`, inside `.rb-prose`.
 *
 * `.rb-legacy` is kept below as a CSS bridge only — it remaps a set of
 * light-theme Tailwind utilities (`text-gray-900`, `border-gray-300` and so
 * on) onto the dark palette, for whichever migrated posts' MDX still carries
 * them from the original hand-written JSX bodies. New posts written directly
 * in the CMS editor don't need it. Whether anything still depends on it is a
 * separate cleanup, not this one.
 *
 * `.rb-prose` handles the parts the bridge cannot: heading sizes and link
 * colour, which posts do not set at all and which inherit badly.
 */
export default function PostPage({ post, children, related = [] }) {
  const crumbs = breadcrumbSchema([
    { name: 'Home', url: '/' },
    { name: 'Writing', url: '/blog' },
    { name: post.title, url: `/blog/${post.slug}` },
  ]);

  const published = new Date(`${post.date}T00:00:00Z`).toLocaleDateString('en-IN', {
    day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
  });

  return (
    <main className="relative bg-void text-hi">
      <StructuredData data={crumbs} />
      <MeshBackdrop />
      <SiteNav />

      <article className="relative z-10 pt-14 md:pt-20">
        <header className="mx-auto w-[min(760px,92%)]">
          <Reveal>
            <p className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11.5px] uppercase tracking-[.09em] text-low">
              <Link href="/blog" className="transition-colors hover:text-hi">Writing</Link>
              <span aria-hidden="true">·</span>
              <span className="text-mesh-ember">{post.category}</span>
              <span aria-hidden="true">·</span>
              <time dateTime={post.date}>{published}</time>
              {post.readTime && (<><span aria-hidden="true">·</span><span>{post.readTime}</span></>)}
            </p>
            <h1 className="mt-4 text-[30px] font-semibold leading-[1.1] tracking-[-.032em] text-hi md:text-[42px]">
              {post.title}
            </h1>
            {post.description && (
              <p className="mt-5 text-[16px] leading-relaxed text-mid">{post.description}</p>
            )}
          </Reveal>
        </header>

        <div className="mx-auto mt-10 w-[min(760px,92%)] border-t border-glassline pt-10">
          <div className="rb-legacy rb-prose">{children}</div>
        </div>
      </article>

      {related.length > 0 && (
        <section className="relative z-10 mt-16 border-t border-glassline py-14">
          <div className="mx-auto w-[min(1100px,92%)]">
            <h2 className="text-[20px] font-semibold tracking-[-.02em] text-hi">Next</h2>
            <ul className="mt-6 grid min-w-0 gap-4 md:grid-cols-3">
              {related.map((r) => (
                <li key={r.slug} className="min-w-0">
                  <Link
                    href={`/blog/${r.slug}`}
                    className="rb-bento-card block h-full rounded-2xl border border-glassline p-5 transition-colors hover:border-ember/40"
                  >
                    <p className="text-[11px] uppercase tracking-[.09em] text-mesh-ember">{r.category}</p>
                    <p className="mt-2 text-[14.5px] font-semibold leading-[1.3] tracking-[-.012em] text-hi">{r.title}</p>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        </section>
      )}

      <section className="relative z-10 border-t border-glassline py-20">
        <div className="mx-auto w-[min(680px,93%)]">
          <div className="mb-10 text-center">
            <h2 className="text-[28px] font-semibold leading-[1.1] tracking-[-.032em] text-hi md:text-[34px]">
              See it on your own menu.
            </h2>
            <p className="mt-4 text-[15px] text-mid">Fifteen minutes, your dishes, your screens.</p>
          </div>
          <GlassPanel className="p-6 md:p-8"><DemoForm sourcePage={`blog_${post.slug}`} /></GlassPanel>
        </div>
      </section>

      <SiteFooter />
      <StickyDemoBar sourcePage={`blog_${post.slug}`} />
    </main>
  );
}
