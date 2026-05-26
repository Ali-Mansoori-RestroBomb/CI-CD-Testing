// RefineDeck — the shuffle/refine micro-control under a result.
// Three quick modifier buttons that re-run /recommend with appended phrases.
// "Different one" rerolls; "Cheaper" / "Cozier" / "Lively" nudge the vibe.

const NUDGES = [
  { key: 'reroll',   label: '🎲 different one',   suffix: 'show me a different option' },
  { key: 'cheaper',  label: '💸 cheaper',         suffix: 'something cheaper, under 500' },
  { key: 'cozier',   label: '🕯️ cozier',          suffix: 'something cozier, quieter' },
  { key: 'livelier', label: '🔥 livelier',        suffix: 'somewhere more lively, music maybe' },
]

export function RefineDeck({ baseQuery, onRefine }) {
  return (
    <div className="mt-6">
      <p className="text-micro font-mono uppercase tracking-[0.22em] text-cream-dim mb-3 px-1">
        not quite right? ↓
      </p>
      <div className="flex gap-2 overflow-x-auto no-scrollbar -mx-5 px-5 pb-1">
        {NUDGES.map((n, i) => (
          <button
            key={n.key}
            onClick={() => onRefine(`${baseQuery} — ${n.suffix}`)}
            className={[
              'shrink-0 px-4 py-3 rounded-chip',
              'bg-canvas-700 text-cream hover:bg-canvas-600 transition',
              'text-caption font-medium',
              'border border-canvas-500 hover:border-cyan',
            ].join(' ')}
            style={{
              animation: `staggerIn 0.5s cubic-bezier(0.22, 1, 0.36, 1) both`,
              animationDelay: `${i * 70}ms`,
            }}
          >
            {n.label}
          </button>
        ))}
      </div>
    </div>
  )
}
