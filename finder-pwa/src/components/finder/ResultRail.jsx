// ResultRail — horizontal swipe rail of full PlaceCard components.
//
// Props:
//   picks          PlaceCard-compatible pick objects (rail or API shape)
//   tierLabel      optional header string (e.g. "the real sushi options in Mira Road")
//   widenAvailable show a trailing "see places worth a trip?" CTA card
//   onWiden        called when the widen CTA is tapped
//   onMore         when provided, a trailing 'show more' card extends this rail
//   source         tracking source tag (default 'rail')
//
// Hero is just the first card; the second card peeks right to afford swiping.
// ConciergeCard.jsx is intentionally untouched (Task 11 handles the swap-in).
//
// Impression tracking (§5.1 v2 semantics):
//   - If IntersectionObserver is available: fire track('search_impression', …)
//     only when a card scrolls ≥50% into the viewport. seen: true.
//   - Fallback (old browsers): fire all impressions on mount. seen: false.
import { useRef, useEffect } from 'react'
import { PlaceCard } from './PlaceCard'
import { track } from '../../lib/track'

export function ResultRail({ picks = [], tierLabel, widenAvailable, onWiden, onMore, onReject, source = 'rail' }) {
  // Refs for the card wrapper divs — populated by the ref-callback below.
  const cardRefs = useRef([])
  // Set of slugs already fired — prevents double-counting on re-intersect.
  const firedSet = useRef(new Set())

  useEffect(() => {
    if (!picks || picks.length === 0) return

    // ── Fallback: old browsers that lack IntersectionObserver ────────────────
    if (typeof IntersectionObserver === 'undefined') {
      picks.forEach((pick, i) => {
        if (pick.slug && !firedSet.current.has(pick.slug)) {
          firedSet.current.add(pick.slug)
          track('search_impression', { restaurantId: pick.slug, resultPosition: i, seen: false, source })
        }
      })
      return
    }

    // ── Primary path: IntersectionObserver at 50% threshold ─────────────────
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return
          const idx = Number(entry.target.dataset.railIndex)
          const pick = picks[idx]
          if (!pick || !pick.slug) return
          if (firedSet.current.has(pick.slug)) return
          firedSet.current.add(pick.slug)
          track('search_impression', { restaurantId: pick.slug, resultPosition: idx, seen: true, source })
        })
      },
      { threshold: 0.5 }
    )

    cardRefs.current.forEach((el) => { if (el) observer.observe(el) })

    return () => { observer.disconnect() }
  }, [picks, source]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!picks || picks.length === 0) return null

  return (
    <div data-testid="result-rail" className="w-full">
      {/* Optional tier label header */}
      {tierLabel && (
        <p className="font-mono text-micro uppercase tracking-[0.12em] text-acid px-5 mb-2">
          {tierLabel}
        </p>
      )}

      {/* Horizontal snap rail */}
      <div className="overflow-x-auto snap-x snap-mandatory flex gap-3 px-5 pb-3">
        {picks.map((pick, i) => (
          // Wrapper div holds the data-rail-index attribute read by the observer callback.
          <div
            key={pick.slug || i}
            data-rail-index={i}
            ref={(el) => { cardRefs.current[i] = el }}
          >
            <PlaceCard
              pick={pick}
              onReject={onReject}
              source={source}
            />
          </div>
        ))}

        {/* Show-more CTA card — extends THIS rail with the next page of
            genuinely new places (excludeSlugs pagination). Last card after
            the picks, per live-test ask 2026-06-11. */}
        {onMore && (
          <button
            onClick={onMore}
            className="w-[72vw] max-w-[300px] shrink-0 snap-center rounded-2xl bg-canvas-700/50 overflow-hidden flex flex-col items-center justify-center gap-3 px-6 py-10 text-center"
            style={{ border: '1px solid rgba(124,255,178,0.15)' }}
          >
            <span className="text-3xl">➕</span>
            <p className="font-mono text-micro uppercase tracking-[0.14em] text-acid">
              show more
            </p>
            <p className="font-mono text-micro uppercase tracking-[0.14em] text-cream-dim leading-relaxed">
              next picks for the same ask
            </p>
          </button>
        )}

        {/* Widen CTA card — same snap dimensions, dimmer treatment */}
        {widenAvailable && (
          <button
            onClick={onWiden}
            className="w-[72vw] max-w-[300px] shrink-0 snap-center rounded-2xl bg-canvas-700/50 overflow-hidden flex flex-col items-center justify-center gap-3 px-6 py-10 text-center"
            style={{ border: '1px solid rgba(124,255,178,0.15)' }}
          >
            <span className="text-3xl">🌍</span>
            <p className="font-mono text-micro uppercase tracking-[0.14em] text-cream-dim leading-relaxed">
              that's everything genuinely here
            </p>
            <p className="font-mono text-micro uppercase tracking-[0.14em] text-acid">
              see places worth a trip?
            </p>
          </button>
        )}
      </div>
    </div>
  )
}
