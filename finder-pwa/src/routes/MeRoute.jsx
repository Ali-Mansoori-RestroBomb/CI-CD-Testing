// MeRoute — the user's taste profile at /me. Surfaces:
//   • score (big, display face, the "you" headline)
//   • 4 stat tiles: tags / shares / returns / points
//   • food-personality teaser (placeholder until F17 ships in Phase 3 of PRD)
//   • "save your profile" CTA (placeholder for Phase 6 OAuth)
// Empty state when score=0 is its own designed scene, not a hand-wave.

import { useEffect } from 'react'
import { Link } from 'react-router-dom'
import { useScore } from '../hooks/useScore'
import { track } from '../lib/track'
import { SettingsPanel } from '../components/finder/SettingsPanel'
import { PlateEditor } from '../components/finder/PlateEditor'
import { PushToggle } from '../components/finder/PushToggle'

export default function MeRoute() {
  const s = useScore()
  const isEmpty = s.score === 0 && s.tagCount === 0
  useEffect(() => { track('score_viewed', { score: s.score, tags: s.tagCount }) }, [])

  return (
    <section className="stage flex flex-col">
      <div className="relative z-10 max-w-xl mx-auto w-full px-5 py-8 stagger">
        <p className="text-micro font-mono uppercase tracking-[0.22em] text-cream-dim">
          ↓ you · taste profile
        </p>

        {/* Score hero — glow + tagline */}
        <div className="mt-3 relative">
          <span
            aria-hidden
            className="absolute -inset-6 bg-magenta opacity-20 blur-3xl rounded-full pointer-events-none"
          />
          <div className="relative flex items-baseline gap-4">
            <span
              className="display tight text-cream leading-none"
              style={{
                fontSize: 'clamp(112px, 32vw, 220px)',
                fontVariationSettings: "'wdth' 80, 'opsz' 96",
                textShadow: '0 0 40px rgba(255, 0, 122, 0.35)',
              }}
            >
              {s.score}
            </span>
            <span className="text-acid display text-h2 lowercase tight">
              points
            </span>
          </div>
          <p className="relative mt-1 text-caption font-mono uppercase tracking-[0.18em] text-cream-dim">
            ↑ {isEmpty ? 'tag your first spot to start' : 'your taste, in numbers'}
          </p>
        </div>

        {/* Stats grid */}
        <div className="mt-7 grid grid-cols-3 gap-2.5">
          <Stat label="tags"    value={s.tagCount}    accent="magenta" />
          <Stat label="shares"  value={s.shareCount}  accent="flame" />
          <Stat label="returns" value={s.returnCount} accent="acid" />
        </div>

        {/* Empty state when no activity */}
        {isEmpty ? (
          <div
            className="mt-8 surface px-5 py-7 text-center"
            style={{ animation: 'staggerIn 0.6s ease-out both' }}
          >
            <span
              className="sticker bg-canvas-600 text-cream inline-flex mb-4"
              style={{ '--sticker-tilt': '-4deg' }}
            >
              ✦ getting started
            </span>
            <p className="display text-h2 tight">
              tag your <br />
              <span className="text-magenta">first spot.</span>
            </p>
            <p className="mt-3 text-lead text-cream-muted leading-snug max-w-xs mx-auto">
              the more you tag, the sharper your picks get. it&apos;s self-interest, not altruism.
            </p>
            <Link
              to="/"
              className="mt-6 inline-flex items-center gap-2 min-h-[52px] px-6 rounded-chip bg-canvas-700 hover:bg-canvas-600 border border-magenta text-cream transition"
              style={{ boxShadow: '0 0 0 1px rgba(255, 0, 122, 0.25), 0 8px 24px -8px rgba(255, 0, 122, 0.4)' }}
            >
              <span className="display text-h3 lowercase tight">find a place</span>
              <span className="text-magenta text-xl">→</span>
            </Link>
          </div>
        ) : (
          <>
            {/* Food personality teaser */}
            <div className="mt-8 surface px-5 py-6">
              <span
                className="sticker bg-cyan text-canvas inline-flex mb-3"
                style={{ '--sticker-tilt': '-2deg' }}
              >
                ✦ food personality
              </span>
              <p className="display text-h2 tight">
                {derivePersonality(s)}
              </p>
              <p className="mt-2 text-caption text-cream-muted">
                we&apos;ll refine this as you tag more. no diet-shaming, just identity.
              </p>
            </div>

            {/* Encouragement */}
            <div className="mt-6 px-1">
              <p className="text-caption text-cream-muted leading-snug">
                <span className="annotated text-acid">share to earn faster.</span>{' '}
                a share is worth +2 to your score; a confirmed return is +5.
              </p>
            </div>
          </>
        )}

        {/* Cross-device CTA — Phase 6 hook */}
        <div className="mt-10 px-1">
          <p className="text-micro font-mono uppercase tracking-[0.22em] text-cream-dim mb-2">
            ↓ cross-device
          </p>
          <button
            disabled
            className="w-full min-h-[68px] px-5 py-4 rounded-card bg-canvas-800 text-left border border-cyan/30 hover:border-cyan/50 transition flex items-center justify-between gap-3"
          >
            <span className="flex-1">
              <span className="display text-h3 lowercase tight text-cream block">
                save my profile
              </span>
              <span className="block text-micro font-mono uppercase tracking-[0.18em] text-cyan/80 mt-1">
                google / apple · soon
              </span>
            </span>
            <span className="sticker bg-canvas-700 text-cyan shrink-0" style={{ '--sticker-tilt': '-2deg' }}>
              ⌖ wip
            </span>
          </button>
        </div>

        {/* Plate profile — dietary + allergen preferences, applied to every search */}
        <div className="mt-10">
          <p className="text-micro font-mono uppercase tracking-[0.22em] text-cream-dim mb-4">
            ↓ plate profile
          </p>
          <div className="surface px-5 py-5">
            <PlateEditor />
          </div>
        </div>

        {/* Notifications */}
        <div className="mt-10">
          <p className="text-micro font-mono uppercase tracking-[0.22em] text-cream-dim mb-4">
            ↓ notifications
          </p>
          <PushToggle />
        </div>

        {/* Settings + data rights */}
        <div className="mt-10">
          <p className="text-micro font-mono uppercase tracking-[0.22em] text-cream-dim mb-4">
            ↓ settings
          </p>
          <SettingsPanel />
        </div>

        <Link
          to="/"
          className="mt-8 block text-center text-cream-muted text-caption font-mono uppercase tracking-[0.18em] hover:text-cream transition"
        >
          ← back to discover
        </Link>
      </div>
    </section>
  )
}

function Stat({ label, value, accent }) {
  const bar = accent === 'magenta' ? 'bg-magenta'
            : accent === 'flame'   ? 'bg-flame'
            : 'bg-acid'
  const accentText = accent === 'magenta' ? 'text-magenta'
                   : accent === 'flame'   ? 'text-flame'
                   : 'text-acid'
  return (
    <button
      type="button"
      className="relative surface px-4 py-5 text-left min-h-[92px] hover:-translate-y-0.5 active:scale-[0.98] transition will-change-transform overflow-hidden"
      aria-label={`${label}: ${value || 0}`}
    >
      <span className={`absolute top-0 left-0 w-12 h-1 ${bar}`} />
      <p className="display text-h1 tight tabular-nums leading-none">
        {value || 0}
      </p>
      <p className={`mt-3 text-micro font-mono uppercase tracking-[0.18em] ${value > 0 ? accentText : 'text-cream-dim'}`}>
        {label}
      </p>
    </button>
  )
}

function derivePersonality(s) {
  if (s.tagCount === 0) return 'explorer · just getting started'
  if (s.tagCount < 3) return 'newcomer · finding your spots'
  if (s.tagCount < 8) return 'regular · taste taking shape'
  if (s.shareCount > s.tagCount * 0.4) return 'connector · friend\'s recco'
  if (s.returnCount > 1) return 'loyalist · you have favorites'
  return 'adventurous eater · diverse tags'
}
