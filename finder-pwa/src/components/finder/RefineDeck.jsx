// RefineDeck — the shuffle/refine micro-control under a result. A slim row of
// four minimalist glass chips (real line icon + short label) that re-run
// /recommend with appended modifier phrases.
import { Shuffle, PiggyBank, Sofa, Flame, Plus } from 'lucide-react'

const NUDGES = [
  // suffixes kept SHORT (≤4 words) so the engine reads them as refinements
  // (is_followup) and keeps the current area, not as a fresh search.
  { key: 'reroll',   Icon: Shuffle,   label: 'different one', short: 'different', suffix: 'a different one' },
  { key: 'cheaper',  Icon: PiggyBank, label: 'cheaper',       short: 'cheaper',   suffix: 'something cheaper, under 500' },
  { key: 'cozier',   Icon: Sofa,      label: 'cozier',        short: 'cozier',    suffix: 'something cozier, quieter' },
  { key: 'livelier', Icon: Flame,     label: 'livelier',      short: 'livelier',  suffix: 'somewhere more lively' },
  // live-test ask 2026-06-11: a load-more affordance after the rail
  { key: 'more',     Icon: Plus,      label: 'more options',  short: 'more',      suffix: 'show me more options' },
]

export function RefineDeck({ baseQuery, onRefine }) {
  return (
    <div className="mt-6">
      <p className="text-micro font-mono uppercase tracking-[0.2em] text-cream-dim mb-2.5 px-1">
        not quite right?
      </p>
      <div className="flex flex-wrap gap-2">
        {NUDGES.map((n) => {
          const Icon = n.Icon
          return (
            <button
              key={n.key}
              onClick={() => onRefine(n.suffix)}
              className="chip"
            >
              <Icon size={14} strokeWidth={2} aria-hidden />
              <span>{n.short}</span>
              {/* Only the REMAINDER of the full label (labels start with `short`), so the
                  accessible name reads cleanly as the full label and CONTAINS the visible
                  text — clears axe label-content-name-mismatch. Keeps the e2e regex
                  (different one|cheaper|…) matching on text content. No aria-label override. */}
              <span className="sr-only">{n.label.slice(n.short.length)}</span>
            </button>
          )
        })}
      </div>
    </div>
  )
}
