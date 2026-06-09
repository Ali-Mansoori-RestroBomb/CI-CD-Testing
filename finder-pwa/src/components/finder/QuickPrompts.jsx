// QuickPrompts — the vibe bento. Frosted-glass tiles, each lit by its OWN glow
// colour (--vibe), over the dark glow base + flavor orb (neon-zine glass). The
// first tile is a wide "feature" vibe; the rest are a 2-col grid. Tap → fires
// /recommend via the concierge (skips structured intake).

import { useState } from 'react'
import { track } from '../../lib/track'

const PRESETS = [
  // No static area in any query — the vibe + the user's live location decide
  // where; a hardcoded neighbourhood (e.g. "in bandra west") sent every tapper
  // to that area regardless of where they are.
  { emoji: '🎲', label: 'surprise me',   q: 'surprise me with a great spot',                      vibe: '#ff5a2e', feature: true },
  { emoji: '💛', label: 'cozy date',     q: 'cozy romantic date spot under 1500',                 vibe: '#ff007a' },
  { emoji: '🥂', label: 'friends night', q: 'lively place for friends tonight under 1500',         vibe: '#ffb020' },
  { emoji: '🌃', label: '1am hunger',    q: 'late night food open after 11pm',                     vibe: '#8b5cf6' },
  { emoji: '💸', label: 'cheap eats',    q: 'cheap good food under 500',                           vibe: '#c4ff00' },
  // Tucked behind "+ more"
  { emoji: '🍜', label: 'solo comfort',  q: 'cozy quiet solo dinner, comfort food, anywhere',      vibe: '#00d9ff' },
  { emoji: '🌹', label: 'anniversary',   q: 'classy romantic anniversary dinner premium',          vibe: '#ff3a98' },
  { emoji: '🎉', label: 'birthday',      q: 'lively fun birthday spot with friends',               vibe: '#ea580c' },
  { emoji: '🌧️', label: 'rainy day',     q: 'cozy comfort food for a rainy day',                  vibe: '#5ce6ff' },
]

const VISIBLE = 5   // feature + two rows of two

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
            style={{
              '--vibe': p.vibe,
              animation: 'staggerIn 0.6s cubic-bezier(0.22, 1, 0.36, 1) both',
              animationDelay: `${i * 55}ms`,
            }}
            className={[
              'vibe-tile glass rounded-card text-left text-cream',
              'flex flex-col justify-between transition-[box-shadow] duration-300',
              p.feature ? 'col-span-2 min-h-[104px] p-5' : 'min-h-[116px] p-4',
            ].join(' ')}
          >
            {/* the tile's own colour bloom — blooms brighter on press */}
            <span aria-hidden className="vibe-bloom" />
            <span className={p.feature ? 'text-4xl leading-none' : 'text-3xl leading-none'}>{p.emoji}</span>
            <span className={['display lowercase tight leading-none mt-3', p.feature ? 'text-h2' : 'text-h3'].join(' ')}>
              {p.label}
            </span>
          </button>
        ))}
      </div>

      {!expanded && PRESETS.length > VISIBLE && (
        <button
          onClick={() => setExpanded(true)}
          className="mt-2.5 w-full min-h-[44px] px-4 py-2.5 rounded-card glass text-cream-muted hover:text-cream transition flex items-center justify-center gap-2"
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
