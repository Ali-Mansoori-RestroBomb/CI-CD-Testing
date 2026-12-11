// PickList — renders the solved shortlist. Hydrates each slug via
// GET /finder/restaurant/:slug (the same detail endpoint RestaurantRoute uses) with
// a small concurrency cap, maps the detail doc into a compact card, and shows the
// top-3 by default with a "show more" that reveals up to all 9. Each card carries a
// <VoteBar> with the live tally. If any group member has allergens, every card shows
// a "confirm allergens with staff" note (we can't guarantee kitchen cross-contact).
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { VoteBar } from './VoteBar'
import { AlertTriangle, Star } from 'lucide-react'

const PRICE_MARK = { value: '₹', mid: '₹₹', premium: '₹₹₹' }
const PLACEHOLDER = 'linear-gradient(135deg, #ff007a 0%, #ea580c 60%, #c4ff00 120%)'

// Map the full detail doc → the small shape the card needs.
function toCard(slug, doc) {
  const g = doc?.google || doc?.sources?.google || {}
  return {
    slug,
    name: doc?.name || slug,
    area: doc?.area,
    cuisines: doc?.cuisines || [],
    priceBand: doc?.priceBand,
    rating: g.rating ?? null,
    reviewCount: g.reviewCount ?? 0,
    photoUrl: g.photoUrls?.[0] || null,
  }
}

// Hydrate a list of slugs with a tiny concurrency limit so we don't open 9
// requests at once. Returns a slug→card map (partial as it fills in).
async function hydrate(api, slugs, onCard) {
  const queue = [...slugs]
  const workers = Array.from({ length: 3 }, async () => {
    while (queue.length) {
      const slug = queue.shift()
      try {
        const doc = await api.get(`/restaurant/${slug}`)
        onCard(slug, toCard(slug, doc))
      } catch {
        // Slug failed to hydrate — fall back to a name-only minimal card.
        onCard(slug, { slug, name: slug, cuisines: [] })
      }
    }
  })
  await Promise.all(workers)
}

function GroupPickCard({ card, hasAllergens, votes, myDeviceId, onVote }) {
  const nav = useNavigate()
  if (!card) {
    return (
      <article className="surface px-5 py-6">
        <p className="text-cream-dim text-caption">loading pick…</p>
      </article>
    )
  }
  const heroBg = card.photoUrl ? `url("${card.photoUrl}")` : PLACEHOLDER
  return (
    <article className="surface overflow-hidden">
      <button onClick={() => nav(`/r/${card.slug}`)} className="text-left w-full block">
        <div className="relative h-32 bg-cover bg-center" style={{ backgroundImage: heroBg }}>
          <span aria-hidden className="absolute inset-x-0 bottom-0 h-16 bg-gradient-to-b from-transparent to-canvas-900" />
        </div>
        <div className="px-4 pt-3">
          <p className="text-cream font-medium leading-tight">{card.name}</p>
          <p className="mt-1 text-caption font-mono uppercase tracking-[0.14em] text-cream-muted truncate">
            {card.area}
            {card.cuisines?.length > 0 && (
              <>
                <span className="mx-2 text-cream-dim">·</span>
                {card.cuisines.slice(0, 2).join(' · ')}
              </>
            )}
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {card.rating != null && (
              <span className="sticker bg-canvas-600 text-cream !py-1 !px-2 flex items-center gap-1" style={{ '--sticker-tilt': '-2deg' }}>
                <Star size={10} fill="currentColor" aria-hidden /> {card.rating.toFixed(1)}{' '}
                <span className="opacity-60">({(card.reviewCount || 0).toLocaleString('en-IN')})</span>
              </span>
            )}
            <span className="sticker bg-acid text-canvas !py-1 !px-2" style={{ '--sticker-tilt': '3deg' }}>
              {PRICE_MARK[card.priceBand] || '₹₹'}
            </span>
          </div>
        </div>
      </button>

      <div className="px-4 pt-3 pb-4 flex items-center justify-between gap-3">
        <VoteBar slug={card.slug} votes={votes} myDeviceId={myDeviceId} onVote={onVote} />
        <span className="font-mono text-micro uppercase tracking-[0.14em] text-cream-dim">
          details →
        </span>
      </div>

      {hasAllergens && (
        <p className="px-4 pb-3 text-micro text-flame leading-snug flex items-center gap-1">
          <AlertTriangle size={11} aria-hidden /> confirm allergens with the staff — we can&apos;t guarantee the kitchen.
        </p>
      )}
    </article>
  )
}

export function PickList({ api, slugs = [], hasAllergens, votes, myDeviceId, onVote }) {
  const [cards, setCards] = useState({})
  const [showAll, setShowAll] = useState(false)

  useEffect(() => {
    let alive = true
    setCards({})
    if (slugs.length) {
      hydrate(api, slugs, (slug, card) => {
        if (alive) setCards((prev) => ({ ...prev, [slug]: card }))
      })
    }
    return () => { alive = false }
    // re-hydrate when the shortlist changes (re-solve)
  }, [api, slugs.join('|')])

  if (!slugs.length) return null

  const shown = showAll ? slugs : slugs.slice(0, 3)

  return (
    <div className="flex flex-col gap-4">
      {shown.map((slug) => (
        <GroupPickCard
          key={slug}
          card={cards[slug]}
          hasAllergens={hasAllergens}
          votes={votes}
          myDeviceId={myDeviceId}
          onVote={onVote}
        />
      ))}

      {slugs.length > 3 && !showAll && (
        <button
          onClick={() => setShowAll(true)}
          className="w-full min-h-[48px] rounded-card bg-canvas-700 hover:bg-canvas-600 border border-canvas-500 hover:border-cyan text-cream-muted hover:text-cream transition font-mono text-caption uppercase tracking-[0.16em]"
        >
          show {slugs.length - 3} more ↓
        </button>
      )}
    </div>
  )
}
