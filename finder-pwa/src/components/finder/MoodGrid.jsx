// MoodGrid — step 2. Six oversized sticker-tiles with per-mood color tints.
// Each unselected tile is a dark surface with a subtle radial of its accent.
// Selected tile flips to cream-on-canvas, tilts -2deg, sprouts a checkmark sticker.
import { Flame, Sparkles, Leaf, Heart, Wine, Zap } from 'lucide-react'

// Map each mood to a lucide icon component (no emoji).
const MOOD_ICONS = {
  cozy:      Flame,
  lively:    Zap,
  aesthetic: Sparkles,
  chill:     Leaf,
  romantic:  Heart,
  classy:    Wine,
}

const MOODS = [
  { key: 'cozy',      label: 'cozy',      accent: '#ff007a', tilt: -2 },
  { key: 'lively',    label: 'lively',    accent: '#ea580c', tilt:  3 },
  { key: 'aesthetic', label: 'aesthetic', accent: '#ff007a', tilt: -1 },
  { key: 'chill',     label: 'chill',     accent: '#c4ff00', tilt:  2 },
  { key: 'romantic',  label: 'romantic',  accent: '#ff007a', tilt: -3 },
  { key: 'classy',    label: 'classy',    accent: '#00d9ff', tilt:  1 },
]

export function MoodGrid({ selected, onChange }) {
  const toggle = (key) => {
    if (selected.includes(key)) onChange(selected.filter(k => k !== key))
    else onChange([...selected, key])
  }

  return (
    <div className="grid grid-cols-2 gap-3 sm:gap-4">
      {MOODS.map((m, i) => {
        const on = selected.includes(m.key)
        return (
          <button
            key={m.key}
            aria-pressed={on}
            aria-label={m.label}
            onClick={() => toggle(m.key)}
            className={[
              'group relative aspect-square overflow-hidden rounded-card',
              'flex flex-col items-center justify-center gap-3',
              'transition-all duration-300 ease-out',
              'will-change-transform',
              on
                ? 'bg-cream text-canvas scale-[1.02]'
                : 'bg-canvas-700 text-cream hover:bg-canvas-600',
            ].join(' ')}
            style={{
              transform: on ? `rotate(${m.tilt}deg) scale(1.02)` : undefined,
              boxShadow: on ? `0 0 0 2px ${m.accent}, 0 16px 40px -10px ${m.accent}80` : undefined,
              animationDelay: `${i * 80}ms`,
            }}
          >
            {/* Radial accent in unselected state */}
            {!on && (
              <span
                aria-hidden
                className="absolute inset-0 opacity-30 transition-opacity group-hover:opacity-50"
                style={{
                  background: `radial-gradient(120% 80% at 50% 100%, ${m.accent}40, transparent 65%)`,
                }}
              />
            )}

            {/* Selected: floating check sticker */}
            {on && (
              <span
                className="absolute top-3 right-3 sticker bg-canvas text-cream"
                style={{ '--sticker-tilt': '6deg' }}
              >
                picked
              </span>
            )}

            <span className="relative z-10 transition-transform group-active:scale-90">
              {(() => { const Icon = MOOD_ICONS[m.key]; return Icon ? <Icon size={56} strokeWidth={1.5} aria-hidden /> : null })()}
            </span>
            <span className="display text-h3 lowercase tight relative z-10">
              {m.label}
            </span>

            {/* Bottom-left ID code, monospace */}
            <span
              className={[
                'absolute bottom-3 left-3 text-micro font-mono uppercase tracking-[0.18em]',
                on ? 'text-canvas/60' : 'text-cream-dim',
              ].join(' ')}
            >
              {String(i + 1).padStart(2, '0')} / 06
            </span>
          </button>
        )
      })}
    </div>
  )
}
