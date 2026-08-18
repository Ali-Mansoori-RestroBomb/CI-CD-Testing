'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import Reveal from '../../components/site/Reveal';

/**
 * The blog index.
 *
 * Filtered by category rather than paginated: there are a dozen posts, and a
 * pager on twelve items is furniture. The category buttons come from the posts
 * themselves, so adding one to a new category needs no change here.
 *
 * Posts are ordered newest first by `date`, which is an ISO string — comparing
 * them as strings is correct for that format and avoids constructing a Date per
 * comparison during render.
 */
export default function BlogIndex({ posts }) {
  const [category, setCategory] = useState('All');

  const categories = useMemo(
    () => ['All', ...[...new Set(posts.map((p) => p.category))].sort()],
    [posts],
  );

  const shown = useMemo(() => {
    const list = category === 'All' ? posts : posts.filter((p) => p.category === category);
    return [...list].sort((a, b) => (a.date < b.date ? 1 : -1));
  }, [posts, category]);

  return (
    <div>
      <div role="group" aria-label="Filter by topic" className="flex flex-wrap gap-2">
        {categories.map((c) => (
          <button
            key={c}
            type="button"
            aria-pressed={c === category}
            onClick={() => setCategory(c)}
            className={`rounded-full border px-3.5 py-1.5 text-[12.5px] transition-colors ${
              c === category ? 'border-transparent bg-hi font-semibold text-void' : 'border-glassline text-mid hover:text-hi'
            }`}
          >
            {c}
          </button>
        ))}
      </div>

      {/* min-w-0 on the grid and the cards — a grid item's default min-width is
          auto, and one long title pushes the document wider than the phone. */}
      <ul className="mt-9 grid min-w-0 gap-4 md:grid-cols-2">
        {shown.map((p, i) => (
          <Reveal key={p.slug} delay={Math.min(i, 5) * 50}>
            <li className="min-w-0">
              <Link
                href={`/blog/${p.slug}`}
                className="rb-bento-card block h-full rounded-2xl border border-glassline p-6 transition-colors hover:border-ember/40"
              >
                <p className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11.5px] uppercase tracking-[.09em] text-low">
                  <span className="text-mesh-ember">{p.category}</span>
                  <span aria-hidden="true">·</span>
                  <time dateTime={p.date}>
                    {new Date(`${p.date}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })}
                  </time>
                  {p.readTime && (<><span aria-hidden="true">·</span><span>{p.readTime}</span></>)}
                </p>
                <h2 className="mt-3 text-[17px] font-semibold leading-[1.25] tracking-[-.015em] text-hi">{p.title}</h2>
                <p className="mt-2.5 text-[13.5px] leading-relaxed text-mid">{p.description}</p>
                <span className="mt-4 inline-flex items-center gap-1.5 text-[13px] text-mesh-ember">
                  Read
                  <svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M3 8h9M8.5 4.5L12 8l-3.5 3.5" />
                  </svg>
                </span>
              </Link>
            </li>
          </Reveal>
        ))}
      </ul>

      {shown.length === 0 && (
        <p className="mt-9 text-[14px] text-mid">Nothing under that topic yet.</p>
      )}
    </div>
  );
}
