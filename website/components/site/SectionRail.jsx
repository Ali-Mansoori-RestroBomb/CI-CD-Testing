'use client';

import { useEffect, useState } from 'react';

/**
 * A sticky rail of the page's sections, so a deep scroll is navigable.
 *
 * The research this page is built on is blunt about the cost of length: 74% of
 * viewing time lands in the first two screenfuls, and everything past them
 * shares the remaining quarter. Ten sections is a deliberate trade — the
 * product genuinely has four order channels, a brain and a marketing kit, and
 * a visitor who scrolls this far is self-selected. The rail is the mitigation:
 * it makes the depth legible and lets someone jump rather than swim.
 *
 * Hidden below `lg`, where there is no gutter to put it in and a phone's own
 * scrollbar already does the job.
 *
 * IntersectionObserver rather than a scroll handler: no listener firing on
 * every frame, and the browser does the intersection maths off the main
 * thread. The `-45% 0px -45%` margin narrows the viewport to a band across its
 * middle, so "current" means the section crossing the centre of the screen
 * rather than whichever one happens to touch the top edge.
 */
export default function SectionRail({ items }) {
  const [active, setActive] = useState(items[0]?.id);

  useEffect(() => {
    const nodes = items.map((i) => document.getElementById(i.id)).filter(Boolean);
    if (nodes.length === 0) return undefined;
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) if (e.isIntersecting) setActive(e.target.id);
      },
      { rootMargin: '-45% 0px -45% 0px', threshold: 0 },
    );
    for (const n of nodes) io.observe(n);
    return () => io.disconnect();
  }, [items]);

  return (
    <nav
      aria-label="Sections"
      className="pointer-events-none fixed right-5 top-1/2 z-30 hidden -translate-y-1/2 lg:block"
    >
      <ul className="pointer-events-auto flex flex-col items-end gap-1">
        {items.map((i) => {
          const on = i.id === active;
          return (
            <li key={i.id}>
              <a
                href={`#${i.id}`}
                aria-current={on ? 'true' : undefined}
                className="group flex items-center justify-end gap-2.5 py-1.5 pl-3"
              >
                <span
                  className={`whitespace-nowrap text-[11px] tracking-[.02em] transition-all duration-300 ${
                    on ? 'text-mid opacity-100' : 'text-low opacity-0 group-hover:opacity-100'
                  }`}
                >
                  {i.label}
                </span>
                <span
                  className={`block h-px transition-all duration-300 ${
                    on ? 'w-6 bg-ember' : 'w-3 bg-glassline group-hover:w-5 group-hover:bg-mid'
                  }`}
                />
              </a>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
