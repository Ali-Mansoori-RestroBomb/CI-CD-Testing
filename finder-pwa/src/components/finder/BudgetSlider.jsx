// BudgetSlider — step 4. Three big horizontal cards: VALUE / MID / PREMIUM.
// Acid-green accent on the selected card. Each card has ₹ visual + per-head range.

const BANDS = [
  { key: 'value',   label: 'value',   sub: '< ₹500',   marker: '₹',   tilt: -2 },
  { key: 'mid',     label: 'mid',     sub: '₹500–1500', marker: '₹₹',  tilt:  2 },
  { key: 'premium', label: 'premium', sub: '₹1500+',   marker: '₹₹₹', tilt: -1 },
]

export function BudgetSlider({ value, onChange }) {
  return (
    <div className="grid grid-cols-3 gap-2 sm:gap-3">
      {BANDS.map((b) => {
        const on = value === b.key
        return (
          <button
            key={b.key}
            aria-pressed={on}
            onClick={() => onChange(b.key)}
            className={[
              'group relative flex flex-col items-start gap-2 p-4 sm:p-5 rounded-card',
              'transition-all duration-300 ease-out will-change-transform',
              'min-h-[140px]',
              on
                ? 'bg-cream text-canvas'
                : 'bg-canvas-700 text-cream hover:bg-canvas-600',
            ].join(' ')}
            style={{
              transform: on ? `rotate(${b.tilt}deg) scale(1.03)` : undefined,
              boxShadow: on
                ? '0 0 0 2px #c4ff00, 0 16px 36px -10px rgba(196, 255, 0, 0.5)'
                : undefined,
            }}
          >
            <span
              className={[
                'display text-mega leading-none tight',
                on ? 'text-canvas' : 'text-acid',
              ].join(' ')}
              style={{
                fontVariationSettings: "'wdth' 72, 'opsz' 96",
              }}
            >
              {b.marker}
            </span>
            <span className="display text-h3 lowercase tight">{b.label}</span>
            <span
              className={[
                'text-caption font-mono',
                on ? 'text-canvas/60' : 'text-cream-dim',
              ].join(' ')}
            >
              {b.sub}/head
            </span>
            {on && (
              <span
                className="absolute -top-2 -right-2 sticker bg-acid text-canvas"
                style={{ '--sticker-tilt': '-6deg' }}
              >
                pick
              </span>
            )}
          </button>
        )
      })}
    </div>
  )
}
