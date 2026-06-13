// Lean "also worth a look" strip under the hero card. Each alternate links to
// its detail page; the backend already tagged a one-word `reason`.
import { Link } from 'react-router-dom'
import { track } from '../../lib/track'
import { Star } from 'lucide-react'

export function ConciergeAlternates({ alternates, recId }) {
  const items = (alternates || []).slice(0, 3)
  if (items.length === 0) return null
  return (
    <div className="shrink-0 self-start max-w-[92%] w-full mt-1">
      <p className="font-mono text-micro text-cream-dim mb-1 px-1">also worth a look</p>
      <div className="flex flex-col gap-1">
        {items.map(a => (
          <Link key={a.slug} to={`/r/${a.slug}`} state={{ recId }}
            onClick={() => track('alternative_clicked', { restaurantId: a.slug })}
            className="flex items-center justify-between rounded-xl bg-canvas-700 px-3 py-2 hover:bg-canvas-600 transition">
            <span className="text-caption text-cream">{a.name}</span>
            <span className="font-mono text-micro text-cream-dim">
              {a.rating != null ? <span className="inline-flex items-center gap-0.5"><Star size={10} fill="currentColor" aria-hidden />{a.rating}</span> : ''}{a.reason ? ` · ${a.reason}` : ''}
            </span>
          </Link>
        ))}
      </div>
    </div>
  )
}
