// VibeTagPrompt — post-visit "how was it?" tag picker.
// 8 canonical vibe tags (per PRD §7.D F14 — the unit that makes everything work).
// Slides in below the restaurant card; on submit fires POST /finder/feedback.

import { useState } from 'react'

const TAGS = [
  { key: 'date_night_win',       emoji: '💛', label: 'date night win',     accent: 'magenta', tilt: -2 },
  { key: 'group_chaos_approved', emoji: '🥂', label: 'group chaos approved', accent: 'flame',   tilt:  3 },
  { key: 'solo_sad_noodles',     emoji: '🍜', label: 'solo sad noodles',   accent: 'cyan',    tilt: -1 },
  { key: 'chill_safe_bet',       emoji: '🌿', label: 'chill safe bet',     accent: 'acid',    tilt:  2 },
  { key: 'romantic_top_tier',    emoji: '🌹', label: 'romantic top tier',  accent: 'magenta', tilt: -3 },
  { key: 'brunch_goals',         emoji: '🥞', label: 'brunch goals',       accent: 'flame',   tilt:  1 },
  { key: 'hidden_gem',           emoji: '💎', label: 'hidden gem',         accent: 'acid',    tilt: -2 },
  { key: 'overrated_skip',       emoji: '😬', label: 'overrated, skip',    accent: 'canvas',  tilt:  3 },
]

const ACCENT_STYLES = {
  magenta: { ring: '#ff007a', shadow: '0 0 0 2px #ff007a, 0 14px 30px -10px rgba(255,0,122,0.5)' },
  flame:   { ring: '#ea580c', shadow: '0 0 0 2px #ea580c, 0 14px 30px -10px rgba(234,88,12,0.5)' },
  cyan:    { ring: '#00d9ff', shadow: '0 0 0 2px #00d9ff, 0 14px 30px -10px rgba(0,217,255,0.5)' },
  acid:    { ring: '#c4ff00', shadow: '0 0 0 2px #c4ff00, 0 14px 30px -10px rgba(196,255,0,0.5)' },
  canvas:  { ring: '#666',    shadow: '0 0 0 2px #555, 0 10px 20px -8px rgba(0,0,0,0.5)' },
}

export function VibeTagPrompt({ onSubmit, onSkip, submitting = false }) {
  const [picked, setPicked] = useState(null)

  return (
    <section
      className="surface px-5 py-7 stagger"
      style={{ animation: 'staggerIn 0.6s ease-out both' }}
    >
      <span
        className="sticker bg-cream text-canvas inline-flex mb-3"
        style={{ '--sticker-tilt': '-3deg' }}
      >
        ✦ post-visit
      </span>
      <h3 className="display text-h1 tight">how was it?</h3>
      <p className="mt-2 text-lead text-cream-muted">
        one tag.
        <span className="annotated text-acid ml-2">sharpens your future picks.</span>
      </p>

      <div className="mt-6 grid grid-cols-2 gap-2.5">
        {TAGS.map((t) => {
          const on = picked === t.key
          const a = ACCENT_STYLES[t.accent]
          return (
            <button
              key={t.key}
              data-testid="vibe-tag"
              onClick={() => setPicked(t.key)}
              aria-pressed={on}
              className={[
                'relative flex items-center gap-2.5 px-4 py-3 rounded-card text-left',
                'transition-all duration-300 ease-out will-change-transform',
                on
                  ? 'bg-cream text-canvas scale-[1.04]'
                  : 'bg-canvas-700 text-cream hover:bg-canvas-600',
              ].join(' ')}
              style={{
                transform: on ? `rotate(${t.tilt}deg) scale(1.04)` : undefined,
                boxShadow: on ? a.shadow : undefined,
              }}
            >
              <span className="text-2xl leading-none shrink-0">{t.emoji}</span>
              <span className="text-caption sm:text-body font-medium leading-tight lowercase tight">
                {t.label}
              </span>
              {on && (
                <span
                  className="absolute -top-2 -right-2 sticker bg-canvas text-cream !px-2 !py-1"
                  style={{ '--sticker-tilt': '8deg' }}
                >
                  ✓
                </span>
              )}
            </button>
          )
        })}
      </div>

      <div className="mt-7 flex items-center gap-3">
        <button
          disabled={!picked || submitting}
          onClick={() => onSubmit(picked)}
          className="btn-pill flex-1 bg-flame text-canvas hover:bg-flame-500 shadow-glow-flame disabled:bg-canvas-600 disabled:text-cream-dim disabled:shadow-none"
        >
          {submitting ? 'tagging…' : 'tag it →'}
        </button>
        <button
          onClick={onSkip}
          disabled={submitting}
          className="px-4 py-3 text-cream-muted hover:text-cream font-mono text-caption uppercase tracking-[0.18em]"
        >
          skip
        </button>
      </div>
    </section>
  )
}
