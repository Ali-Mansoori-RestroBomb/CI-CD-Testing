import { useState } from 'react';
import { Link } from 'react-router-dom';
import { filterSettings } from './settingsSearch.js';

/**
 * Vertical navigation rail for the Settings two-pane shell.
 *
 * Props:
 *   categories — filtered list from getVisibleCategories()
 *   activeId   — current category id
 *
 * UX notes (ui-ux-pro-max):
 *   - Search input ≥40px touch height (h-10 = 40px) per touch-target-size rule
 *   - Active state: bg-orange-50 + text-orange-700 + font-semibold (brand orange)
 *   - Focus rings: focus-visible:ring-2 focus-visible:ring-orange-500 (Priority 1 – accessibility)
 *   - 44 px min touch area: py-2.5 + text-sm achieves ~38 px; ring-offset gives space
 *   - nav-label-icon: each item shows both icon and text label (Priority 9)
 *   - Empty state "No settings match" when filterSettings returns []
 *   - Section hints shown as small sub-labels when match is section-level only
 */

// Inline SVG magnifying glass — 20×20 viewBox, currentColor, no fill
const SearchIcon = (
  <svg
    viewBox="0 0 20 20"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.5"
    strokeLinecap="round"
    strokeLinejoin="round"
    width="16"
    height="16"
    aria-hidden="true"
  >
    <circle cx="8.5" cy="8.5" r="5" />
    <path d="M17 17 L12.5 12.5" />
  </svg>
);

export default function SettingsRail({ categories, activeId }) {
  const [query, setQuery] = useState('');

  // Apply search filter — empty query returns all categories unchanged
  const filtered = filterSettings(categories, query);
  const trimmedQuery = query.trim().toLowerCase();

  return (
    <nav className="w-full md:w-56 shrink-0" aria-label="Settings navigation">
      {/* Search input */}
      <div className="relative mb-3">
        <span
          className="pointer-events-none absolute inset-y-0 left-2.5 flex items-center text-slate-400"
          aria-hidden="true"
        >
          {SearchIcon}
        </span>
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search settings…"
          aria-label="Search settings"
          className={[
            'h-10 w-full rounded-lg border border-slate-200 bg-white py-0 pl-8 pr-3',
            'text-sm text-slate-700 placeholder:text-slate-400',
            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500 focus-visible:ring-offset-1',
            'transition-colors',
          ].join(' ')}
        />
      </div>

      {/* Empty state */}
      {filtered.length === 0 && (
        <p className="px-3 py-4 text-sm text-slate-400" role="status">
          No settings match
        </p>
      )}

      {/* Filtered category list */}
      <ul className="space-y-0.5" role="list">
        {filtered.map(({ category: c, matchedSections }) => {
          const isActive = c.id === activeId;

          // Show section hints when the match was section-level, not category-label level.
          // A category-label match includes ALL sections; a section-level match is a subset.
          const isSectionOnlyMatch =
            trimmedQuery.length > 0 &&
            !c.label.toLowerCase().includes(trimmedQuery) &&
            matchedSections.length < c.sections.length;

          // Also show hints when category has section-level matches even if it's a full
          // subset coincidence — detect by checking category label didn't match.
          const showHints =
            trimmedQuery.length > 0 && !c.label.toLowerCase().includes(trimmedQuery);

          return (
            <li key={c.id}>
              <Link
                to={`/settings/${c.id}`}
                aria-current={isActive ? 'page' : undefined}
                className={[
                  'flex flex-col rounded-lg px-3 py-2.5 text-sm transition-colors',
                  'min-h-[44px] justify-center',
                  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500 focus-visible:ring-offset-1',
                  isActive
                    ? 'bg-orange-50 text-orange-700 font-semibold'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900',
                ].join(' ')}
              >
                <span className="flex items-center gap-3">
                  {c.icon && (
                    <span
                      className={`shrink-0 ${isActive ? 'text-orange-600' : 'text-slate-400'}`}
                      aria-hidden="true"
                    >
                      {c.icon}
                    </span>
                  )}
                  <span>{c.label}</span>
                </span>
                {/* Section sub-labels shown when match is section-level */}
                {showHints && matchedSections.length > 0 && (
                  <ul className="mt-1 space-y-0.5 pl-7" aria-label={`Matching sections in ${c.label}`}>
                    {matchedSections.map((s) => (
                      <li
                        key={s.id}
                        className={`text-xs ${isActive ? 'text-orange-500' : 'text-slate-400'}`}
                      >
                        {s.label}
                      </li>
                    ))}
                  </ul>
                )}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
