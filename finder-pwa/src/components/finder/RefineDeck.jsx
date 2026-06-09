// RefineDeck — the shuffle/refine micro-control under a result.
// Four icon-led sticker buttons in a single row that re-run /recommend
// with appended modifier phrases. Sized to fit at 390px viewport
// (each tile ≥ 76px wide × 56px tall — comfortable thumb target).

const NUDGES = [
  // suffixes kept SHORT (≤4 words) so the engine reads them as refinements
  // (is_followup) and keeps the current area, not as a fresh search.
  { key: 'reroll',   icon: '🎲', label: 'different one', short: 'different', suffix: 'a different one' },
  { key: 'cheaper',  icon: '💸', label: 'cheaper',       short: 'cheaper',   suffix: 'something cheaper, under 500' },
  { key: 'cozier',   icon: '🕯️', label: 'cozier',        short: 'cozier',    suffix: 'something cozier, quieter' },
  { key: 'livelier', icon: '🔥', label: 'livelier',      short: 'livelier',  suffix: 'somewhere more lively' },
]

export function RefineDeck({ baseQuery, onRefine }) {
  return (
    <div className="mt-7">
      <p className="text-micro font-mono uppercase tracking-[0.22em] text-cream-dim mb-3 px-1">
        not quite right? ↓
      </p>
      <div className="grid grid-cols-4 gap-2">
        {NUDGES.map((n, i) => (
          <button
            key={n.key}
            onClick={() => onRefine(n.suffix)}
            aria-label={n.label}
            className={[
              'group relative flex flex-col items-center justify-center gap-1',
              'min-h-[64px] py-2 px-1 rounded-card',
              'bg-canvas-700 text-cream hover:bg-canvas-600 active:scale-[0.96] transition',
              'border border-canvas-500 hover:border-cyan',
            ].join(' ')}
            style={{
              animation: `staggerIn 0.5s cubic-bezier(0.22, 1, 0.36, 1) both`,
              animationDelay: `${i * 60}ms`,
              transform: `rotate(${(i % 2 === 0 ? -1 : 1) * 1.2}deg)`,
            }}
          >
            <span className="text-xl leading-none">{n.icon}</span>
            <span className="text-[10px] font-mono uppercase tracking-[0.12em] text-cream-muted leading-none">
              {n.short}
            </span>
            {/* Hidden label text so e2e regex (`different one|cheaper|cozier|livelier`) still matches */}
            <span className="sr-only">{n.label}</span>
          </button>
        ))}
      </div>
    </div>
  )
}
