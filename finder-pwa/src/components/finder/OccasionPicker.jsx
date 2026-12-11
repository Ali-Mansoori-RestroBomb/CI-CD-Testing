// OccasionPicker — step 3. Six icon+label chips in a flowing wrap.
// Selected chip lifts off the surface with a flame-tinted glow.
import { Heart, Wine, Users, Soup, Martini, PartyPopper, Check } from 'lucide-react'

// Map each occasion key to a lucide icon.
const OCCASION_ICONS = {
  date:        Heart,
  friends:     Wine,
  family:      Users,
  solo:        Soup,
  drinks:      Wine,
  celebration: PartyPopper,
}

const OCCASIONS = [
  { key: 'date',        label: 'date',          tilt: -2 },
  { key: 'friends',     label: 'with friends',  tilt:  2 },
  { key: 'family',      label: 'family',        tilt: -1 },
  { key: 'solo',        label: 'solo',          tilt:  3 },
  { key: 'drinks',      label: 'just drinks',   tilt: -3 },
  { key: 'celebration', label: 'celebration',   tilt:  1 },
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
            {(() => { const Icon = OCCASION_ICONS[o.key]; return Icon ? <Icon size={28} strokeWidth={1.5} aria-hidden /> : null })()}
            <span className="display text-h3 lowercase tight">{o.label}</span>
            {on && (
              <span
                className="absolute -top-2 -right-2 sticker bg-flame text-canvas inline-flex items-center"
                style={{ '--sticker-tilt': '8deg' }}
              >
                <Check size={13} aria-hidden />
              </span>
            )}
          </button>
        )
      })}
    </div>
  )
}
