// RecommendationCard — the payoff scene. Hero photo at top (or fallback gradient),
// ConfidenceBadge floats over the photo edge, restaurant name + area + rating
// compress into a tight hierarchy, "why this one" reads like a pull-quote,
// then a full-bleed primary CTA with a secondary reload sticker beneath it.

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
      {/* Hero photo / gradient — full-bleed, gradient mask top + bottom */}
      <div
        className="relative h-52 sm:h-64 bg-cover bg-center"
        style={{ backgroundImage: heroBg }}
      >
        {/* Top gradient veil for legibility against a sticker overlay (if any) */}
        <span
          aria-hidden
          className="absolute inset-x-0 top-0 h-20 bg-gradient-to-b from-canvas/40 to-transparent"
        />
        {/* Bottom gradient veil — fades into card body */}
        <span
          aria-hidden
          className="absolute inset-x-0 bottom-0 h-32 bg-gradient-to-b from-transparent to-canvas-900"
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

      {/* Body — compressed rhythm */}
      <div className="px-5 pt-7 pb-6 stagger">
        {/* Name */}
        <h2 className="display text-h1 tight leading-[0.95] mt-0">
          {pick.name}
        </h2>

        {/* Meta row — area · cuisine (one line, compressed) */}
        <p className="mt-2 text-caption font-mono uppercase tracking-[0.14em] text-cream-muted truncate">
          {pick.area}
          {pick.cuisines?.length > 0 && (
            <>
              <span className="mx-2 text-cream-dim">·</span>
              <span>{pick.cuisines.slice(0, 2).join(' · ')}</span>
            </>
          )}
        </p>

        {/* Rating + price — tight sticker row */}
        <div className="mt-4 flex flex-wrap items-center gap-2">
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
        <blockquote className="mt-6 relative pl-5 border-l-2 border-magenta">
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

        {/* Primary CTA — full width, dominant */}
        <button
          onClick={onTag}
          data-testid="im-going"
          className="btn-pill mt-7 w-full bg-flame text-canvas hover:bg-flame-500 shadow-glow-flame text-lg"
        >
          i&apos;m going →
        </button>

        {/* Secondary "show another" — feels like a real alt, not subordinate */}
        <button
          onClick={onShowAnother}
          className="mt-3 w-full min-h-[48px] rounded-card bg-canvas-700 hover:bg-canvas-600 border border-canvas-500 hover:border-cyan text-cream-muted hover:text-cream transition flex items-center justify-center gap-2"
        >
          <span className="text-lg">↻</span>
          <span className="text-caption font-mono uppercase tracking-[0.18em]">
            show another
          </span>
        </button>
      </div>
    </article>
  )
}
