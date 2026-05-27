// RecommendationCard — the payoff scene. Hero photo at top (or fallback gradient),
// ConfidenceBadge floats over the photo edge, restaurant name fills the card,
// "why this one" reads like a pull-quote, rating/review/price stickers in a row.

import { ConfidenceBadge } from './ConfidenceBadge'

const PRICE_MARK = { value: '₹', mid: '₹₹', premium: '₹₹₹' }
const PLACEHOLDER_GRADIENTS = [
  'linear-gradient(135deg, #ff007a 0%, #ea580c 60%, #c4ff00 120%)',
  'linear-gradient(150deg, #00d9ff 0%, #ff007a 80%)',
  'linear-gradient(220deg, #ea580c 0%, #ff007a 60%, #00d9ff 110%)',
  'linear-gradient(160deg, #c4ff00 0%, #00d9ff 50%, #ff007a 110%)',
]

export function RecommendationCard({ pick, why, confidence, onShowAnother, onTag }) {
  const heroBg = pick.photoUrl
    ? `url("${pick.photoUrl}")`
    : PLACEHOLDER_GRADIENTS[(pick.name || '').length % PLACEHOLDER_GRADIENTS.length]

  return (
    <article data-testid="rec-card" className="relative surface overflow-hidden">
      {/* Hero photo / gradient */}
      <div
        className="relative h-56 sm:h-64 bg-cover bg-center"
        style={{ backgroundImage: heroBg }}
      >
        {/* Dark gradient veil at bottom for legibility */}
        <span
          aria-hidden
          className="absolute inset-0 bg-gradient-to-b from-transparent via-transparent to-canvas-900"
        />
        {/* Scanline grain */}
        <span
          aria-hidden
          className="absolute inset-0 bg-grain-dark opacity-40 mix-blend-overlay"
        />

        {/* Floating confidence sticker — bleeds the photo edge */}
        <div className="absolute -bottom-3 left-5">
          <ConfidenceBadge level={confidence} />
        </div>
      </div>

      {/* Body */}
      <div className="px-5 pt-8 pb-6 stagger">
        <h2 className="display text-mega tight leading-[0.92] mt-0">
          {pick.name}
        </h2>

        <p className="mt-3 text-caption font-mono uppercase tracking-[0.16em] text-cream-muted">
          {pick.area}
          {pick.cuisines?.length > 0 && (
            <>
              <span className="mx-2 text-cream-dim">·</span>
              <span>{pick.cuisines.slice(0, 2).join(' · ')}</span>
            </>
          )}
        </p>

        {/* Rating + price stickers */}
        <div className="mt-5 flex flex-wrap items-center gap-2">
          {pick.rating != null && (
            <span
              className="sticker bg-canvas-600 text-cream"
              style={{ '--sticker-tilt': '-2deg' }}
            >
              ★ {pick.rating?.toFixed(1)}{' '}
              <span className="opacity-60">
                ({pick.reviewCount?.toLocaleString('en-IN') || 0})
              </span>
            </span>
          )}
          <span
            className="sticker bg-acid text-canvas"
            style={{ '--sticker-tilt': '3deg' }}
          >
            {PRICE_MARK[pick.priceBand] || '₹₹'}
            {pick.perHeadInr ? ` · ~₹${pick.perHeadInr}/head` : ''}
          </span>
        </div>

        {/* The "why this one" — pull-quote style */}
        <blockquote className="mt-7 relative pl-5 border-l-2 border-magenta">
          <span
            aria-hidden
            className="absolute -left-2 -top-3 text-magenta text-5xl font-display leading-none select-none"
          >
            “
          </span>
          <p className="text-lead text-cream leading-snug">
            {why}
          </p>
        </blockquote>

        {/* Action row */}
        <div className="mt-7 flex items-center gap-3">
          <button
            onClick={onTag}
            className="btn-pill bg-flame text-canvas hover:bg-flame-500 shadow-glow-flame flex-1"
          >
            i&apos;m going →
          </button>
          <button
            onClick={onShowAnother}
            className="btn-pill bg-canvas-600 text-cream hover:bg-canvas-500 shrink-0 !px-5"
            aria-label="show another"
          >
            ↻
          </button>
        </div>
      </div>
    </article>
  )
}
