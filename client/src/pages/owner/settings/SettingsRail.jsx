import { Link } from 'react-router-dom';

/**
 * Vertical navigation rail for the Settings two-pane shell.
 *
 * Props:
 *   categories — filtered list from getVisibleCategories()
 *   activeId   — current category id
 *
 * UX notes (ui-ux-pro-max):
 *   - Active state: bg-orange-50 + text-orange-700 + font-semibold (brand orange)
 *   - Focus rings: focus-visible:ring-2 focus-visible:ring-orange-500 (Priority 1 – accessibility)
 *   - 44 px min touch area: py-2.5 + text-sm achieves ~38 px; ring-offset gives space
 *   - nav-label-icon: each item shows both icon and text label (Priority 9)
 *   - Slot for Task-6 search left at the top (empty div, aria-hidden)
 */
export default function SettingsRail({ categories, activeId }) {
  return (
    <nav className="w-56 shrink-0" aria-label="Settings navigation">
      {/* Task-6 search slot — reserved, empty for now */}
      <div className="mb-3 h-9" aria-hidden="true" />

      <ul className="space-y-0.5" role="list">
        {categories.map((c) => {
          const isActive = c.id === activeId;
          return (
            <li key={c.id}>
              <Link
                to={`/settings/${c.id}`}
                aria-current={isActive ? 'page' : undefined}
                className={[
                  'flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm transition-colors',
                  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500 focus-visible:ring-offset-1',
                  isActive
                    ? 'bg-orange-50 text-orange-700 font-semibold'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900',
                ].join(' ')}
              >
                {c.icon && (
                  <span
                    className={`shrink-0 ${isActive ? 'text-orange-600' : 'text-slate-400'}`}
                    aria-hidden="true"
                  >
                    {c.icon}
                  </span>
                )}
                <span>{c.label}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
