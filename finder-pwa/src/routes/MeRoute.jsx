// MeRoute — the user's taste profile at /me. Surfaces:
//   • score (big, display face, the "you" headline)
//   • 4 stat tiles: tags / shares / returns / points
//   • food-personality teaser (placeholder until F17 ships in Phase 3 of PRD)
//   • "save your profile" CTA (placeholder for Phase 6 OAuth)
// Empty state when score=0 is its own designed scene, not a hand-wave.

import { Link } from 'react-router-dom'
import { useScore } from '../hooks/useScore'

export default function MeRoute() {
  const s = useScore()
  const isEmpty = s.score === 0 && s.tagCount === 0

  return (
    <section className="stage flex flex-col">
      <div className="relative z-10 max-w-xl mx-auto w-full px-5 py-8 stagger">
        <p className="text-micro font-mono uppercase tracking-[0.22em] text-cream-dim">
          ↓ you · taste profile
        </p>

        {/* Score hero */}
        <div className="mt-2 flex items-baseline gap-4">
          <span
            className="display tight text-cream leading-none"
            style={{
              fontSize: 'clamp(96px, 28vw, 200px)',
              fontVariationSettings: "'wdth' 80, 'opsz' 96",
            }}
          >
            {s.score}
          </span>
          <span className="text-acid display text-h2 lowercase tight">
            points
          </span>
        </div>

        {/* Stats grid */}
        <div className="mt-8 grid grid-cols-3 gap-2.5">
          <Stat label="tags"    value={s.tagCount}    accent="magenta" />
          <Stat label="shares"  value={s.shareCount}  accent="flame" />
          <Stat label="returns" value={s.returnCount} accent="acid" />
        </div>

        {/* Empty state when no activity */}
        {isEmpty ? (
          <div
            className="mt-8 surface px-5 py-8 text-center"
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
              className="mt-6 inline-flex btn-pill bg-flame text-canvas hover:bg-flame-500 shadow-glow-flame"
            >
              find a place →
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
            className="w-full px-5 py-4 rounded-card bg-canvas-700 text-cream-muted text-left border border-canvas-500"
          >
            <span className="display text-h3 lowercase tight">save my profile</span>
            <span className="block text-caption font-mono text-cream-dim mt-1">
              google / apple sign-in · coming soon
            </span>
          </button>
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
  return (
    <div className="relative surface px-4 py-5">
      <span className={`absolute top-0 left-0 w-10 h-1 ${bar}`} />
      <p className="display text-h1 tight tabular-nums leading-none">
        {value || 0}
      </p>
      <p className="mt-2 text-micro font-mono uppercase tracking-[0.18em] text-cream-dim">
        {label}
      </p>
    </div>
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
