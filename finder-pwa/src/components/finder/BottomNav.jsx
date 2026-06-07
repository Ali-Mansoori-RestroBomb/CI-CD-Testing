// BottomNav — native-app-style bottom tab bar. Borderless frosted glass, four
// destinations (home · steps · group · you). Rendered by App only on the tab
// routes; hidden on chat / detail / consent screens. Active tab brightens +
// gets a small acid dot.
import { Link, useLocation } from 'react-router-dom'
import { track } from '../../lib/track'

// Minimal line icons (stroke = currentColor) so they tint with active state.
const ico = { width: 24, height: 24, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round' }

function HomeIcon()  { return <svg {...ico}><path d="M3 10.5 12 3l9 7.5" /><path d="M5.5 9.5V20h13V9.5" /></svg> }
function StepsIcon() { return <svg {...ico}><line x1="4" y1="8" x2="20" y2="8" /><line x1="4" y1="16" x2="20" y2="16" /><circle cx="10" cy="8" r="2.4" /><circle cx="15" cy="16" r="2.4" /></svg> }
function GroupIcon() { return <svg {...ico}><circle cx="9" cy="8" r="3" /><path d="M3.5 20a5.5 5.5 0 0 1 11 0" /><path d="M16 5.6a3 3 0 0 1 0 5.8" /><path d="M20.5 20a5.5 5.5 0 0 0-4-5.3" /></svg> }
function YouIcon()   { return <svg {...ico}><circle cx="12" cy="8" r="3.5" /><path d="M5.5 20a6.5 6.5 0 0 1 13 0" /></svg> }

const TABS = [
  { to: '/',          label: 'home',  Icon: HomeIcon },
  { to: '/find',      label: 'steps', Icon: StepsIcon },
  { to: '/group/new', label: 'group', Icon: GroupIcon, track: () => track('group_start', { source: 'bottom_nav' }) },
  { to: '/me',        label: 'you',   Icon: YouIcon },
]

// Tab routes where the bar shows (kept in sync with App's render gate).
export const NAV_PATHS = TABS.map((t) => t.to)

export function BottomNav() {
  const { pathname } = useLocation()
  return (
    <nav
      aria-label="Primary"
      className="glass shrink-0 relative z-20 flex items-stretch justify-around px-1"
      style={{
        boxShadow: '0 -14px 34px -22px rgba(0,0,0,0.8)',
        paddingBottom: 'env(safe-area-inset-bottom, 0px)',
      }}
    >
      {TABS.map((t) => {
        const active = t.to === '/' ? pathname === '/' : pathname.startsWith(t.to)
        return (
          <Link
            key={t.to}
            to={t.to}
            aria-current={active ? 'page' : undefined}
            onClick={t.track}
            className={[
              'relative flex-1 flex flex-col items-center justify-center gap-1 py-2.5 min-h-[58px]',
              'transition-colors duration-200',
              active ? 'text-cream' : 'text-cream-dim hover:text-cream-muted',
            ].join(' ')}
          >
            {/* active indicator — a small acid dot */}
            {active && (
              <span aria-hidden className="absolute top-1 h-1 w-1 rounded-full bg-acid"
                style={{ boxShadow: '0 0 8px rgba(196,255,0,0.8)' }} />
            )}
            <t.Icon />
            <span className="text-[10px] font-mono uppercase tracking-[0.14em] leading-none">{t.label}</span>
          </Link>
        )
      })}
    </nav>
  )
}
