// OccasionPicker — step 3. Six emoji+label chips in a flowing wrap.
// Selected chip lifts off the surface with a flame-tinted glow.

const OCCASIONS = [
  { key: 'date',        emoji: '💛', label: 'date',          tilt: -2 },
  { key: 'friends',     emoji: '🥂', label: 'with friends',  tilt:  2 },
  { key: 'family',      emoji: '👨‍👩‍👧', label: 'family',        tilt: -1 },
  { key: 'solo',        emoji: '🍜', label: 'solo',          tilt:  3 },
  { key: 'drinks',      emoji: '🍸', label: 'just drinks',   tilt: -3 },
  { key: 'celebration', emoji: '🎉', label: 'celebration',   tilt:  1 },
]

export function OccasionPicker({ value, onChange }) {
  return (
    <div className="flex flex-wrap gap-3">
      {OCCASIONS.map((o) => {
        const on = value === o.key
        return (
          <button
            key={o.key}
            aria-pressed={on}
            onClick={() => onChange(o.key)}
            className={[
              'group relative inline-flex items-center gap-3 px-5 py-4 rounded-card',
              'transition-all duration-300 ease-out will-change-transform',
              on
                ? 'bg-cream text-canvas'
                : 'bg-canvas-700 text-cream hover:bg-canvas-600',
            ].join(' ')}
            style={{
              transform: on ? `rotate(${o.tilt}deg) scale(1.04)` : undefined,
              boxShadow: on
                ? '0 0 0 2px #ea580c, 0 18px 40px -10px rgba(234, 88, 12, 0.6)'
                : undefined,
            }}
          >
            <span className="text-3xl leading-none">{o.emoji}</span>
            <span className="display text-h3 lowercase tight">{o.label}</span>
            {on && (
              <span
                className="absolute -top-2 -right-2 sticker bg-flame text-canvas"
                style={{ '--sticker-tilt': '8deg' }}
              >
                ✓
              </span>
            )}
          </button>
        )
      })}
    </div>
  )
}
