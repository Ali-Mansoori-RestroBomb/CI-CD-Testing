'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { SEGMENTS, ANNUAL_MONTHS_FREE } from '../../data/pricing';

/**
 * The plans, one segment at a time.
 *
 * Four segments and eleven plans do not go on a page at once — a grid of
 * eleven cards is a wall nobody prices themselves against. The switcher makes
 * the reader answer "what kind of place is this?" first, which is the question
 * our own product asks at onboarding anyway, and then shows them two, three or
 * four plans.
 *
 * A `?plan=qsr` in the URL is honoured so a link from an ad or a sales email
 * lands on the right segment. It is read here in an effect rather than from
 * `searchParams` in the page: this site is a static export, and touching
 * searchParams in a server component opts the route into dynamic rendering and
 * fails the build. Read once on mount, never kept in sync — a starting point,
 * not a router.
 */
export default function PricingTables() {
  const [active, setActive] = useState('restaurant');

  useEffect(() => {
    const wanted = new URLSearchParams(window.location.search).get('plan');
    if (SEGMENTS.some((s) => s.key === wanted)) setActive(wanted);
  }, []);
  const segment = SEGMENTS.find((s) => s.key === active) ?? SEGMENTS[0];

  return (
    <div>
      {/* Real buttons in a tablist, so this is operable from a keyboard and
          announces itself. It was a row of styled divs before. */}
      <div role="tablist" aria-label="Kind of place" className="flex flex-wrap gap-2">
        {SEGMENTS.map((s) => (
          <button
            key={s.key}
            role="tab"
            type="button"
            aria-selected={s.key === active}
            onClick={() => setActive(s.key)}
            className={`rounded-full border px-4 py-2 text-[13px] transition-colors ${
              s.key === active
                ? 'border-transparent bg-hi text-void font-semibold'
                : 'border-glassline text-mid hover:text-hi'
            }`}
          >
            {s.label}
          </button>
        ))}
      </div>

      <p className="mt-5 max-w-[62ch] text-[14px] leading-relaxed text-mid">{segment.blurb}</p>

      {/* min-w-0 on the grid and on every card: a grid item's default
          min-width is auto, and one long bullet pushes the whole document
          wider than the phone. See scripts/check-mobile.mjs. */}
      <div className="mt-8 grid min-w-0 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {segment.plans.map((p) => (
          <div
            key={p.tier}
            className={`flex min-w-0 flex-col rounded-2xl border p-6 ${
              p.highlight ? 'border-ember/40 bg-glass' : 'border-glassline'
            }`}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-[15px] font-semibold text-hi">{p.name}</h3>
                <p className="mt-0.5 text-[12.5px] text-low">{p.tagline}</p>
              </div>
              {p.badge && (
                <span className="shrink-0 rounded-full border border-ember/40 px-2.5 py-1 text-[10.5px] font-semibold uppercase tracking-[.08em] text-mesh-ember">
                  {p.badge}
                </span>
              )}
            </div>

            <p className="mt-5 flex items-baseline gap-1">
              <span className="text-[30px] font-semibold tracking-[-.03em] text-hi">{p.price}</span>
              {p.period && <span className="text-[13px] text-low">{p.period}</span>}
            </p>

            <ul className="mt-5 space-y-2.5">
              {p.adds.map((line) => (
                <li key={line} className="flex gap-2.5 text-[13px] leading-relaxed text-mid">
                  <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="mt-[3px] shrink-0 text-mesh-ember" aria-hidden="true">
                    <path d="M3 8.5l3.2 3.2L13 4.8" />
                  </svg>
                  <span className="min-w-0">{line}</span>
                </li>
              ))}
            </ul>

            {/* Named plainly rather than hidden. A buyer who finds out after
                paying is a refund and a review; one who reads it here and
                picks the tier above is the outcome we wanted anyway. */}
            {p.notYet?.length > 0 && (
              <p className="mt-5 border-t border-glassline pt-4 text-[12.5px] leading-relaxed text-low">
                <span className="font-semibold text-mid">Not on this plan: </span>
                {p.notYet.join(' · ')}
              </p>
            )}

            <Link
              href="/book-demo"
              data-track={`pricing_${p.tier}`}
              className={`mt-6 inline-flex justify-center rounded-full px-5 py-2.5 text-[13px] font-semibold transition-opacity hover:opacity-90 ${
                p.highlight
                  ? 'bg-gradient-to-b from-white to-[#e8e2ff] text-[#170d2e]'
                  : 'border border-glassline text-hi'
              }`}
            >
              {p.cta || `Start on ${p.name}`}
            </Link>
          </div>
        ))}
      </div>

      {segment.note && (
        <p className="mt-6 max-w-[70ch] text-[13px] leading-relaxed text-low">{segment.note}</p>
      )}

      <p className="mt-6 text-[13px] text-mid">
        Pay for a year and {ANNUAL_MONTHS_FREE} months are free — every plan’s yearly price is ten
        times its monthly one.
      </p>
    </div>
  );
}
