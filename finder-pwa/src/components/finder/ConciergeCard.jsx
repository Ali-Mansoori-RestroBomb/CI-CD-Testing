// Rich in-chat hero card. Real data only: rating, signature dishes, a "why"
// line, photo, and a direct action row (Call / Directions / Zomato) from the
// backend's bookingUrls. Name/photo taps through to /r/:slug. The alternates
// strip renders beneath the hero.
import { useNavigate } from 'react-router-dom'
import { track } from '../../lib/track'
import { buildCardActions } from './cardActions'
import { ConciergeAlternates } from './ConciergeAlternates'

export function ConciergeCard({ rec }) {
  const nav = useNavigate()
  const p = rec?.pick
  if (!p) return null

  const openDetail = () => {
    track('concierge_pick', { restaurantId: p.slug, area: p.area })
    nav(`/r/${p.slug}`, { state: { recId: rec.recId } })
  }
  const onAction = (a) => track(a.ev, { restaurantId: p.slug, area: p.area })

  const actions = buildCardActions(p.bookingUrls || {})
  const meta = [p.area, p.cuisines?.slice(0, 2).join(', '), p.perHeadInr ? `~₹${p.perHeadInr}` : null]
    .filter(Boolean).join(' · ')

  return (
    <>
      <div className="self-start max-w-[92%] w-full rounded-2xl bg-canvas-700 overflow-hidden"
        style={{ border: '1px solid rgba(124,255,178,0.3)' }}>
        <button onClick={openDetail} className="text-left w-full">
          {p.photoUrl && (
            <img src={p.photoUrl} alt={p.name} loading="lazy"
              className="w-full h-32 object-cover" />
          )}
          <div className="px-4 pt-3">
            <p className="text-cream font-medium leading-tight">{p.name}</p>
            <p className="font-mono text-micro text-cream-dim mt-0.5">{meta}</p>
            {(p.rating != null) && (
              <p className="font-mono text-micro text-cream-dim mt-0.5">
                ⭐ {p.rating}{p.reviewCount ? ` (${p.reviewCount})` : ''}
              </p>
            )}
            {p.signatureDishes?.length > 0 && (
              <p className="text-caption text-cream mt-1">🍽 {p.signatureDishes.join(' · ')}</p>
            )}
            {p.whyLine && <p className="text-caption text-cream-dim mt-1 italic">"{p.whyLine}"</p>}
          </div>
        </button>
        {actions.length > 0 && (
          <div className="flex gap-2 px-4 py-3 flex-wrap">
            {actions.map(a => (
              <a key={a.key} href={a.href} onClick={() => onAction(a)}
                {...(a.ext ? { target: '_blank', rel: 'noreferrer' } : {})}
                className="btn-pill bg-cream text-canvas text-caption px-3 py-1.5">
                {a.label}
              </a>
            ))}
          </div>
        )}
      </div>
      <ConciergeAlternates alternates={rec.backups} recId={rec.recId} />
    </>
  )
}
