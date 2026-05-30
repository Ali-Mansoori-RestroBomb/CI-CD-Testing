// QuickPrompts — 2-column grid of natural-language presets.
// Mobile-first: at 390px viewport, two cards fit side-by-side with breathing room.
// Default surfaces 6 cards; tap "+ 3 more" to reveal the remaining presets.
//
// Tap a card → fires /recommend (skips the structured intake entirely).

import { useState } from 'react'
import { track } from '../../lib/track'

const PRESETS = [
  { emoji: '🌶️', label: 'surprise me',   q: 'surprise me with a great spot in mumbai',            tilt: -2, glow: 'shadow-glow-flame'   },
  { emoji: '💛', label: 'cozy date',     q: 'cozy romantic date spot in bandra west under 1500',  tilt:  3, glow: 'shadow-glow-magenta' },
  { emoji: '🥂', label: 'friends night', q: 'lively place for friends tonight under 1500',        tilt: -1, glow: 'shadow-glow-flame'   },
  { emoji: '🍜', label: 'solo comfort',  q: 'cozy quiet solo dinner, comfort food, anywhere',     tilt:  2, glow: 'shadow-glow-magenta' },
  { emoji: '💸', label: 'cheap eats',    q: 'cheap good food under 500',                           tilt: -2, glow: 'shadow-glow-acid'    },
  { emoji: '🌃', label: '1am hunger',    q: 'late night food open after 11pm',                     tilt:  1, glow: 'shadow-glow-cyan'    },
  // Tucked behind "+ more"
  { emoji: '🌹', label: 'anniversary',   q: 'classy romantic anniversary dinner premium',          tilt: -3, glow: 'shadow-glow-magenta' },
  { emoji: '🎉', label: 'birthday',      q: 'lively fun birthday spot with friends',               tilt:  2, glow: 'shadow-glow-flame'   },
  { emoji: '🌧️', label: 'rainy day',     q: 'cozy comfort food for a rainy mumbai day',            tilt: -2, glow: 'shadow-glow-cyan'    },
]

const VISIBLE = 6

export function QuickPrompts({ onPick }) {
  const [expanded, setExpanded] = useState(false)
  const cards = expanded ? PRESETS : PRESETS.slice(0, VISIBLE)

  return (
    <div className="px-5">
      <div className="grid grid-cols-2 gap-2.5">
        {cards.map((p, i) => (
          <button
            key={p.q}
            data-testid="quick-prompt"
            onClick={() => { track('quick_prompt_tapped', { query: p.q }); onPick(p.q) }}
            className={[
              'group relative min-h-[88px] py-3 px-4 rounded-card',
              'bg-canvas-700 text-cream hover:bg-canvas-600 transition-all duration-300',
              'flex flex-col items-start justify-between text-left',
              'active:scale-[0.97]',
            ].join(' ')}
            style={{
              animation: `staggerIn 0.6s cubic-bezier(0.22, 1, 0.36, 1) both`,
              animationDelay: `${i * 55}ms`,
              transform: `rotate(${p.tilt * 0.4}deg)`,
            }}
          >
            <div className="flex items-start justify-between w-full">
              <span className="text-2xl leading-none">{p.emoji}</span>
              <span className="text-[10px] font-mono uppercase tracking-[0.14em] text-cream-dim tabular-nums">
                {String(i + 1).padStart(2, '0')}/{String(PRESETS.length).padStart(2, '0')}
              </span>
            </div>
            <span className="display text-h3 lowercase tight leading-none mt-2">
              {p.label}
            </span>

            {/* Hover glow */}
            <span
              aria-hidden
              className={[
                'absolute inset-0 rounded-card opacity-0 group-hover:opacity-100 transition-opacity duration-500 pointer-events-none',
                p.glow,
              ].join(' ')}
            />
          </button>
        ))}
      </div>

      {!expanded && PRESETS.length > VISIBLE && (
        <button
          onClick={() => setExpanded(true)}
          className="mt-3 w-full min-h-[44px] px-4 py-2.5 rounded-card bg-canvas-800 border border-canvas-500 text-cream-muted hover:text-cream hover:border-cyan transition flex items-center justify-center gap-2"
        >
          <span className="text-caption font-mono uppercase tracking-[0.18em]">
            + {PRESETS.length - VISIBLE} more vibes
          </span>
          <span className="text-cyan">↓</span>
        </button>
      )}
    </div>
  )
}
