// QuickPrompts — the vibe bento. Apple-style frosted-glass tiles, each with an
// iOS-style icon tile (real line icon tinted by the tile's --vibe colour) over
// the dark glow base + per-vibe bloom. The first tile is a wide "feature" vibe;
// the rest are a 2-col grid. Tap → fires /recommend via the concierge.

import { useState } from 'react'
import {
  Sparkles, Heart, PartyPopper, MoonStar, Wallet,
  Soup, Wine, Cake, CloudRain,
} from 'lucide-react'
import { track } from '../../lib/track'

const PRESETS = [
  // No static area in any query — the vibe + the user's live location decide
  // where; a hardcoded neighbourhood sent every tapper to that area.
  { Icon: Sparkles,    label: 'surprise me',   q: 'surprise me with a great spot',       vibe: '#ff5a2e', feature: true },
  { Icon: Heart,       label: 'cozy date',     q: 'cozy romantic date spot under 1500',  vibe: '#ff007a' },
  { Icon: PartyPopper, label: 'friends night', q: 'lively place for friends tonight under 1500', vibe: '#ffb020' },
  { Icon: MoonStar,    label: '1am hunger',    q: 'late night food open after 11pm',     vibe: '#8b5cf6' },
  { Icon: Wallet,      label: 'cheap eats',    q: 'cheap good food under 500',           vibe: '#c4ff00' },
  // Tucked behind "+ more"
  { Icon: Soup,        label: 'solo comfort',  q: 'cozy quiet solo dinner, comfort food, anywhere', vibe: '#00d9ff' },
  { Icon: Wine,        label: 'anniversary',   q: 'classy romantic anniversary dinner premium', vibe: '#ff3a98' },
  { Icon: Cake,        label: 'birthday',      q: 'lively fun birthday spot with friends', vibe: '#ea580c' },
  { Icon: CloudRain,   label: 'rainy day',     q: 'cozy comfort food for a rainy day',   vibe: '#5ce6ff' },
]

const VISIBLE = 5   // feature + two rows of two

export function QuickPrompts({ onPick }) {
  const [expanded, setExpanded] = useState(false)
  const cards = expanded ? PRESETS : PRESETS.slice(0, VISIBLE)

  return (
    <div className="px-5">
      <div className="grid grid-cols-2 gap-2.5">
        {cards.map((p, i) => {
          const Icon = p.Icon
          return (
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
                p.feature ? 'col-span-2 min-h-[112px] p-4' : 'min-h-[120px] p-4',
              ].join(' ')}
            >
              {/* the tile's own colour bloom — blooms brighter on press */}
              <span aria-hidden className="vibe-bloom" />
              <span className={['vibe-ic', p.feature ? 'vibe-ic--lg' : ''].join(' ')}>
                <Icon size={p.feature ? 24 : 22} strokeWidth={2} color={p.vibe} aria-hidden />
              </span>
              <span
                className={[
                  'relative z-[1] font-sans lowercase tracking-tight font-semibold leading-none mt-3',
                  p.feature ? 'text-[19px]' : 'text-[15px]',
                ].join(' ')}
              >
                {p.label}
              </span>
            </button>
          )
        })}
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
