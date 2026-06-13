// AreaInput — step 5. Big text input + popular-area chip rail + "use my location".
// Cyan accent. Chips below scroll horizontally.

import { useState } from 'react'
import { MapPin } from 'lucide-react'

const POPULAR = [
  'Bandra West', 'Lower Parel', 'Andheri West', 'Powai',
  'Colaba', 'Juhu', 'Khar West', 'Worli', 'Dadar West',
]

export function AreaInput({ value, onChange, onUseLocation }) {
  const [focused, setFocused] = useState(false)

  return (
    <div className="flex flex-col gap-4">
      <div className="relative">
        <input
          value={value || ''}
          onChange={(e) => onChange(e.target.value)}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          placeholder="bandra west, lower parel…"
          className={[
            'w-full bg-canvas-700 text-cream rounded-card px-5 py-5',
            'display text-h2 placeholder:text-cream-dim placeholder:font-display placeholder:lowercase',
            'transition-all duration-200 outline-none',
            focused
              ? 'shadow-[0_0_0_2px_#00d9ff,0_16px_36px_-10px_rgba(0,217,255,0.4)] bg-canvas-600'
              : 'shadow-none',
          ].join(' ')}
        />
        <span className="absolute right-5 top-1/2 -translate-y-1/2 text-cyan text-2xl pointer-events-none">
          <MapPin size={18} aria-hidden />
        </span>
      </div>

      <button
        onClick={onUseLocation}
        className="self-start text-caption text-cyan font-mono uppercase tracking-[0.18em] hover:text-cyan-glow transition"
      >
        ↻ use my location instead
      </button>

      <div className="flex flex-col gap-2">
        <span className="text-micro font-mono uppercase tracking-[0.18em] text-cream-dim">
          popular tonight
        </span>
        <div className="flex gap-2 overflow-x-auto no-scrollbar -mx-5 px-5 pb-2">
          {POPULAR.map((a) => {
            const on = (value || '').toLowerCase() === a.toLowerCase()
            return (
              <button
                key={a}
                onClick={() => onChange(a)}
                className={[
                  'shrink-0 px-4 py-2 rounded-chip text-caption font-medium transition',
                  on
                    ? 'bg-cyan text-canvas shadow-glow-cyan'
                    : 'bg-canvas-700 text-cream-muted hover:bg-canvas-600 hover:text-cream',
                ].join(' ')}
              >
                {a}
              </button>
            )
          })}
        </div>
      </div>
    </div>
  )
}
