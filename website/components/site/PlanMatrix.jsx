'use client';

import { useEffect, useState } from 'react';

/**
 * What separates the tiers, with no price against any of them.
 *
 * Segmented, because the product is: a cafe has two tiers and a QSR has three,
 * and flattening them into one generic ladder would mean drawing a plan nobody
 * can buy. `?plan=qsr` in the URL picks a segment so an ad can land on the
 * right one — read in an effect rather than from `searchParams`, because this
 * site is a static export and touching searchParams in a server component opts
 * the route into dynamic rendering and fails the build.
 *
 * Rendered twice. From `md` up it is a real <table>, because it is tabular
 * data and a screen reader should be able to say "Waitlist, Growth, yes". Below
 * that it becomes one card per tier, listing what that tier adds — a
 * three-column matrix at 360px either overflows the document (invisible under
 * mobile emulation, see scripts/check-mobile.mjs) or squeezes every column to
 * about four characters.
 *
 * The mobile cards say what a tier ADDS rather than repeating everything it
 * has, because "everything above, plus" is how anyone actually reads a ladder
 * and it keeps the last card from being a wall.
 */

function Tick({ on, label }) {
  if (typeof on === 'string') {
    return <span className="text-[12.5px] tabular-nums text-hi">{on}</span>;
  }
  return on ? (
    <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" className="text-mesh-ember" role="img" aria-label={`${label}: included`}>
      <path d="M3 8.5l3.2 3.2L13 4.8" />
    </svg>
  ) : (
    <span className="text-[13px] text-low" role="img" aria-label={`${label}: not included`}>—</span>
  );
}

export default function PlanMatrix({ segments, footer }) {
  const [active, setActive] = useState('restaurant');

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const wanted = new URLSearchParams(window.location.search).get('plan');
      if (segments.some((t) => t.key === wanted)) setActive(wanted);
    });
    return () => cancelAnimationFrame(frame);
  }, [segments]);

  const segment = segments.find((t) => t.key === active) ?? segments[0];
  const { tiers, groups } = segment;

  /** What a tier adds over the one before it — used by the phone layout. */
  const addedBy = (index) =>
    groups
      .map((g) => ({
        title: g.title,
        rows: g.rows.filter((r) => {
          const here = r.cells[index];
          const before = index === 0 ? false : r.cells[index - 1];
          if (typeof here === 'string') return here !== before;
          return here === true && before !== true;
        }),
      }))
      .filter((g) => g.rows.length > 0);

  return (
    <div>
      <div role="tablist" aria-label="Kind of place" className="flex flex-wrap gap-2">
        {segments.map((t) => (
          <button
            key={t.key}
            role="tab"
            type="button"
            aria-selected={t.key === active}
            onClick={() => setActive(t.key)}
            className={`rounded-full border px-4 py-2 text-[13px] transition-colors ${
              t.key === active
                ? 'border-transparent bg-hi font-semibold text-void'
                : 'border-glassline text-mid hover:text-hi'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      <p className="mt-5 max-w-[62ch] text-[14px] leading-relaxed text-mid">{segment.blurb}</p>

      {/* ── Desktop: the matrix ── */}
      <div className="mt-8 hidden overflow-hidden rounded-2xl border border-glassline md:block">
        <table className="w-full border-collapse text-left">
          <caption className="sr-only">
            What each {segment.label} tier includes. Prices are quoted per outlet.
          </caption>
          <thead>
            <tr className="bg-glass">
              <th scope="col" className="w-[46%] px-5 py-3.5 text-[11.5px] font-semibold uppercase tracking-[.09em] text-low">
                What you get
              </th>
              {tiers.map((name) => (
                <th key={name} scope="col" className="px-5 py-3.5 text-[12.5px] font-semibold text-hi">
                  {name}
                </th>
              ))}
            </tr>
          </thead>
          {groups.map((g) => (
            <tbody key={g.title}>
              <tr className="border-t border-glassline">
                <th
                  scope="colgroup"
                  colSpan={tiers.length + 1}
                  className="bg-glass/40 px-5 py-2.5 text-[11px] font-semibold uppercase tracking-[.1em] text-mesh-ember"
                >
                  {g.title}
                </th>
              </tr>
              {g.rows.map((r) => (
                <tr key={r.label} className="border-t border-glassline">
                  <th scope="row" className="px-5 py-3 text-[13.5px] font-normal leading-relaxed text-mid">
                    {r.label}
                  </th>
                  {r.cells.map((cell, i) => (
                    <td key={tiers[i]} className="px-5 py-3">
                      <Tick on={cell} label={`${r.label}, ${tiers[i]}`} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          ))}
        </table>
      </div>

      {/* ── Phone: one card per tier, saying what it adds ── */}
      <ul className="mt-7 grid min-w-0 gap-4 md:hidden">
        {tiers.map((name, i) => {
          const added = addedBy(i);
          return (
            <li key={name} className="min-w-0 rounded-2xl border border-glassline p-5">
              <p className="text-[15px] font-semibold text-hi">{name}</p>
              <p className="mt-0.5 text-[12.5px] text-low">
                {i === 0 ? 'Where everyone starts' : `Everything in ${tiers[i - 1]}, plus:`}
              </p>
              {added.map((g) => (
                <div key={g.title} className="mt-4">
                  <p className="text-[10.5px] font-semibold uppercase tracking-[.1em] text-mesh-ember">{g.title}</p>
                  <ul className="mt-2 space-y-1.5">
                    {g.rows.map((r) => (
                      <li key={r.label} className="text-[13px] leading-relaxed text-mid">
                        {r.label}
                        {typeof r.cells[i] === 'string' && (
                          <span className="text-hi"> — {r.cells[i]}</span>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </li>
          );
        })}
      </ul>

      {segment.note && (
        <p className="mt-6 max-w-[70ch] text-[13px] leading-relaxed text-low">{segment.note}</p>
      )}

      <p className="mt-6 text-[13.5px] text-mid">
        {footer}
      </p>
    </div>
  );
}
