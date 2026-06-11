// ResultRail — horizontal swipe rail of full PlaceCard components.
//
// Props:
//   picks          PlaceCard-compatible pick objects (rail or API shape)
//   tierLabel      optional header string (e.g. "the real sushi options in Mira Road")
//   widenAvailable show a trailing "see places worth a trip?" CTA card
//   onWiden        called when the widen CTA is tapped
//   source         tracking source tag (default 'rail')
//
// Hero is just the first card; the second card peeks right to afford swiping.
// ConciergeCard.jsx is intentionally untouched (Task 11 handles the swap-in).
import { PlaceCard } from './PlaceCard'

export function ResultRail({ picks = [], tierLabel, widenAvailable, onWiden, onReject, source = 'rail' }) {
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
          <PlaceCard
            key={pick.slug || i}
            pick={pick}
            onReject={onReject}
            source={source}
          />
        ))}

        {/* Widen CTA card — same snap dimensions, dimmer treatment */}
        {widenAvailable && (
          <button
            onClick={onWiden}
            className="w-[85vw] max-w-sm shrink-0 snap-center rounded-2xl bg-canvas-700/50 overflow-hidden flex flex-col items-center justify-center gap-3 px-6 py-10 text-center"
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
