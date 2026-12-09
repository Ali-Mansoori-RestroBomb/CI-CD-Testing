import { NavLink } from 'react-router-dom';
import { ICON_MAP } from '../ui/AppLayout.jsx';

function IconDots() {
  return (
    <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" d="M4 6h16M4 12h16M4 18h16" />
    </svg>
  );
}

const cell = 'flex flex-1 flex-col items-center justify-center gap-0.5 min-h-[44px] px-1 py-1.5 text-[11px] font-medium';

/**
 * Fixed bottom tab bar (mobile only). Up to 4 role-primary tabs + More.
 * Renders nothing when tabs is empty (kitchen/captain single-screen roles).
 * Safe-area aware; page content must add matching bottom padding (AppLayout).
 */
export default function MobileBottomNav({ tabs, onMore }) {
  if (!tabs || tabs.length === 0) return null;
  return (
    <nav
      className="fixed inset-x-0 bottom-0 z-40 flex border-t border-gray-200 bg-white shadow-[0_-1px_3px_rgba(0,0,0,0.06)] md:hidden"
      style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
      aria-label="Primary"
    >
      {tabs.map((t) => {
        const Icon = t.icon || ICON_MAP[t.to];
        return (
          <NavLink
            key={t.to}
            to={t.to}
            className={({ isActive }) => `${cell} ${isActive ? 'text-primary-600' : 'text-gray-500'}`}
          >
            {Icon ? <Icon /> : null}
            <span className="truncate">{t.label}</span>
          </NavLink>
        );
      })}
      <button type="button" onClick={onMore} className={`${cell} text-gray-500`}>
        <IconDots />
        <span>More</span>
      </button>
    </nav>
  );
}
