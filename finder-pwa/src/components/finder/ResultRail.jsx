// ResultRail — horizontal swipe rail of full PlaceCard components.
//
// Props:
//   picks          PlaceCard-compatible pick objects (rail or API shape)
//   tierLabel      optional header string (e.g. "the real sushi options in Mira Road")
//   widenAvailable show a trailing "see places worth a trip?" CTA card
//   onWiden        called when the widen CTA is tapped
//   onMore         async () => number-of-appended-cards; the trailing card owns
//                  its own loading/empty/error feedback and auto-scrolls to the
//                  new cards on success (live-test: a silent tap read as dead)
//   source         tracking source tag (default 'rail')
//
// Hero is just the first card; the second card peeks right to afford swiping.
// ConciergeCard.jsx is intentionally untouched (Task 11 handles the swap-in).
//
// Impression tracking (§5.1 v2 semantics):
//   - If IntersectionObserver is available: fire track('search_impression', …)
//     only when a card scrolls ≥50% into the viewport. seen: true.
//   - Fallback (old browsers): fire all impressions on mount. seen: false.
import { useRef, useEffect, useState } from 'react'
import { PlaceCard } from './PlaceCard'
import { track } from '../../lib/track'
import { Loader2, Sparkles, RotateCw, Plus, Globe, ArrowDown } from 'lucide-react'

export function ResultRail({ picks = [], tierLabel, widenAvailable, onWiden, onMore, onReject, source = 'rail' }) {
  // Refs for the card wrapper divs — populated by the ref-callback below.
  const cardRefs = useRef([])
  // Set of slugs already fired — prevents double-counting on re-intersect.
  const firedSet = useRef(new Set())
  // The scroll container — show-more scrolls it to reveal appended cards.
  const railRef = useRef(null)
  // 'idle' | 'loading' | 'done' (no more results) | 'error'
  const [moreState, setMoreState] = useState('idle')
  // widen CTA: same protocol — onWiden returns the appended count
  const [widenState, setWidenState] = useState('idle')

  async function handleWidenTap() {
    if (widenState === 'loading' || widenState === 'done') return
    setWidenState('loading')
    try {
      const appended = await onWiden()
      setWidenState(appended > 0 ? 'done' : 'empty')
    } catch {
      setWidenState('error')
    }
  }

  async function handleMoreTap() {
    if (moreState === 'loading' || moreState === 'done') return
    setMoreState('loading')
    try {
      const appended = await onMore()
      if (appended > 0) {
        setMoreState('idle')
        // reveal the first new card (they render where the CTA was)
        requestAnimationFrame(() => {
          railRef.current?.scrollBy?.({ left: 280, behavior: 'smooth' })
        })
      } else {
        setMoreState('done')
      }
    } catch {
      setMoreState('error')
    }
  }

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
      <div ref={railRef} className="overflow-x-auto snap-x snap-mandatory flex gap-3 px-5 pb-3">
        {picks.map((pick, i) => (
          // Wrapper holds the data-rail-index for the observer. snap-center + shrink-0
          // MUST be on this direct scroll child (not the inner PlaceCard) or scroll-snap
          // never engages — so the rail snaps cleanly card-to-card.
          <div
            key={pick.slug || i}
            data-rail-index={i}
            ref={(el) => { cardRefs.current[i] = el }}
            className="snap-center shrink-0"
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
            onClick={handleMoreTap}
            disabled={moreState === 'loading' || moreState === 'done'}
            className="w-[72vw] max-w-[300px] h-[480px] shrink-0 snap-center rounded-2xl bg-canvas-700/50 overflow-hidden flex flex-col items-center justify-center gap-3 px-6 text-center disabled:opacity-70"
            style={{ border: '1px solid rgba(124,255,178,0.15)' }}
          >
            <span className="text-3xl" aria-hidden>
              {moreState === 'loading' ? <Loader2 size={32} className="animate-spin" /> : moreState === 'done' ? <Sparkles size={32} /> : moreState === 'error' ? <RotateCw size={32} /> : <Plus size={32} />}
            </span>
            <p className="font-mono text-micro uppercase tracking-[0.14em] text-acid">
              {moreState === 'loading' ? 'finding more…'
                : moreState === 'done' ? "that's everything"
                : moreState === 'error' ? 'try again'
                : 'show more'}
            </p>
            {moreState === 'idle' && (
              <p className="font-mono text-micro uppercase tracking-[0.14em] text-cream-dim leading-relaxed">
                next picks for the same ask
              </p>
            )}
          </button>
        )}

        {/* Widen CTA card — same snap dimensions, dimmer treatment */}
        {widenAvailable && (
          <button
            onClick={handleWidenTap}
            disabled={widenState === 'loading' || widenState === 'done'}
            className="w-[72vw] max-w-[300px] h-[480px] shrink-0 snap-center rounded-2xl bg-canvas-700/50 overflow-hidden flex flex-col items-center justify-center gap-3 px-6 text-center disabled:opacity-70"
            style={{ border: '1px solid rgba(124,255,178,0.15)' }}
          >
            <span className="text-3xl" aria-hidden>
              {widenState === 'loading' ? <Loader2 size={32} className="animate-spin" /> : widenState === 'done' ? <ArrowDown size={32} /> : <Globe size={32} />}
            </span>
            <p className="font-mono text-micro uppercase tracking-[0.14em] text-cream-dim leading-relaxed">
              {widenState === 'loading' ? 'checking further out…'
                : widenState === 'done' ? 'found some — they\u2019re right below'
                : widenState === 'empty' ? 'nothing further out is genuinely worth it'
                : widenState === 'error' ? 'that didn\u2019t go through'
                : "that's everything genuinely here"}
            </p>
            <p className="font-mono text-micro uppercase tracking-[0.14em] text-acid">
              {widenState === 'loading' ? '…'
                : widenState === 'done' ? 'scroll down ↓'
                : widenState === 'error' ? 'tap to retry'
                : widenState === 'empty' ? 'tweak the ask instead?'
                : 'see places worth a trip?'}
            </p>
          </button>
        )}
      </div>
    </div>
  )
}
