// Header — sticky top bar with brand + score badge. Hidden on the welcome hero
// (the hero has its own integrated header). Visible on /find, /r/:slug, /me.

import { Link, useLocation } from 'react-router-dom'
import { useScore } from '../../hooks/useScore'
import { NotificationBell } from '../finder/NotificationBell'
import { Star } from 'lucide-react'

export function Header({ className = '' }) {
  const loc = useLocation()
  const score = useScore()
  if (loc.pathname === '/' || loc.pathname === '/coming-soon') return null

  return (
    <header className={`sticky top-0 z-30 bg-canvas/85 backdrop-blur-xl border-b border-canvas-500/60 ${className}`}>
      <div className="max-w-xl mx-auto px-5 py-3 flex items-center justify-between">
        <Link
          to="/"
          className="sticker bg-cream text-canvas !py-1.5 !px-3"
          style={{ '--sticker-tilt': '-2deg' }}
        >
          ● Restrobomb
        </Link>
        <div className="flex items-center gap-2">
        <NotificationBell />
        <Link
          to="/me"
          className="flex items-center gap-2 px-3 py-1.5 rounded-chip bg-canvas-700 hover:bg-canvas-600 transition"
          aria-label={`your score: ${score.score} points`}
        >
          <Star size={14} className="text-acid" fill="currentColor" aria-hidden />
          <span className="font-mono text-caption font-bold text-cream tabular-nums">
            {score.score}
          </span>
          <span className="text-cream-dim text-micro font-mono uppercase tracking-[0.18em] hidden sm:inline">
            score
          </span>
        </Link>
        </div>
      </div>
    </header>
  )
}
