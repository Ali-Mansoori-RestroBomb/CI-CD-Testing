// Compact in-chat recommendation card. Tap → /r/:slug (deep link, with recId).
import { useNavigate } from 'react-router-dom'
import { track } from '../../lib/track'

export function ConciergeCard({ rec }) {
  const nav = useNavigate()
  const p = rec?.pick
  if (!p) return null
  const go = () => {
    track('concierge_pick', { restaurantId: p.slug, area: p.area })
    nav(`/r/${p.slug}`, { state: { recId: rec.recId } })
  }
  return (
    <button onClick={go}
      className="self-start text-left max-w-[90%] rounded-2xl bg-canvas-700 px-4 py-3 hover:bg-canvas-600 transition"
      style={{ border: '1px solid rgba(124,255,178,0.3)' }}>
      <p className="text-cream font-medium">{p.name}</p>
      <p className="font-mono text-micro text-cream-dim mt-0.5">
        {p.area}{p.cuisines?.length ? ` · ${p.cuisines.slice(0, 2).join(', ')}` : ''}
        {p.perHeadInr ? ` · ~₹${p.perHeadInr}` : ''}
      </p>
      <span className="text-acid text-caption">i'm going →</span>
    </button>
  )
}
