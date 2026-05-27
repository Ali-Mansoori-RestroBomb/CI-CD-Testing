// QuickPrompts — horizontal scroll rail of pre-formed natural-language queries.
// Tap one → immediately fires /recommend (skips the structured intake entirely).

const PRESETS = [
  { emoji: '🌶️', label: 'surprise me',   q: 'surprise me with a great spot in mumbai',            tilt: -2, glow: 'shadow-glow-flame'   },
  { emoji: '💛', label: 'cozy date',     q: 'cozy romantic date spot in bandra west under 1500',  tilt:  3, glow: 'shadow-glow-magenta' },
  { emoji: '🥂', label: 'friends tonight', q: 'lively place for friends tonight under 1500',     tilt: -1, glow: 'shadow-glow-flame'   },
  { emoji: '🍜', label: 'solo comfort',  q: 'cozy quiet solo dinner, comfort food, anywhere',    tilt:  2, glow: 'shadow-glow-magenta' },
  { emoji: '🌹', label: 'anniversary',   q: 'classy romantic anniversary dinner premium',         tilt: -3, glow: 'shadow-glow-magenta' },
  { emoji: '🎉', label: 'birthday',      q: 'lively fun birthday spot with friends',              tilt:  1, glow: 'shadow-glow-flame'   },
  { emoji: '💸', label: 'cheap eats',    q: 'cheap good food under 500',                          tilt: -2, glow: 'shadow-glow-acid'    },
  { emoji: '🌧️', label: 'rainy day',     q: 'cozy comfort food for a rainy mumbai day',           tilt:  3, glow: 'shadow-glow-cyan'    },
  { emoji: '🌃', label: '1am hunger',    q: 'late night food open after 11pm',                    tilt: -1, glow: 'shadow-glow-cyan'    },
]

export function QuickPrompts({ onPick }) {
  return (
    <div className="-mx-5">
      <div className="flex gap-3 overflow-x-auto no-scrollbar px-5 py-3 snap-x snap-mandatory">
        {PRESETS.map((p, i) => (
          <button
            key={p.q}
            data-testid="quick-prompt"
            onClick={() => onPick(p.q)}
            className={[
              'group shrink-0 snap-start relative',
              'min-w-[160px] sm:min-w-[180px] py-4 px-5 rounded-card',
              'bg-canvas-700 text-cream hover:bg-canvas-600 transition-all duration-300',
              'flex flex-col items-start gap-2 text-left',
              'hover:scale-[1.03] active:scale-[0.97]',
            ].join(' ')}
            style={{
              animation: `staggerIn 0.6s cubic-bezier(0.22, 1, 0.36, 1) both`,
              animationDelay: `${i * 60}ms`,
              transform: `rotate(${p.tilt * 0.5}deg)`,
            }}
          >
            <span className="text-3xl leading-none">{p.emoji}</span>
            <span className="display text-h3 lowercase tight leading-none">
              {p.label}
            </span>
            <span className="text-micro font-mono uppercase tracking-[0.16em] text-cream-dim">
              {String(i + 1).padStart(2, '0')} / {String(PRESETS.length).padStart(2, '0')}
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

        {/* Trailing affordance — hint there are more */}
        <span aria-hidden className="shrink-0 w-2" />
      </div>
    </div>
  )
}
