// RecommendationCard — the payoff scene. Hero photo at top (or fallback gradient),
// ConfidenceBadge floats over the photo edge, restaurant name + area + rating
// compress into a tight hierarchy, "why this one" reads like a pull-quote,
// then a full-bleed primary CTA with a secondary reload sticker beneath it.
//
// v2 (2026-05-28): when the matchmaker can't clear the confidence floor,
// `pick` is null and `noMatch` carries an honest empty-state payload —
// renders a different card with an "no strong match" sticker, the gap
// explanation, optional alternative chips, and CTAs to refine / show
// liveliest spots nearby. data-testid="rec-card" stays the same so the
// existing e2e selector still finds the card.

import { useState } from 'react'
import { IndianRupee, AlertTriangle, Star } from 'lucide-react'

import { ConfidenceBadge } from './ConfidenceBadge'

const PRICE_MARK = { value: '₹', mid: '₹₹', premium: '₹₹₹' }
const PLACEHOLDER_GRADIENTS = [
  'linear-gradient(135deg, #ff007a 0%, #ea580c 60%, #c4ff00 120%)',
  'linear-gradient(150deg, #00d9ff 0%, #ff007a 80%)',
  'linear-gradient(220deg, #ea580c 0%, #ff007a 60%, #00d9ff 110%)',
  'linear-gradient(160deg, #c4ff00 0%, #00d9ff 50%, #ff007a 110%)',
]

export function RecommendationCard({
  pick,
  why,
  confidence,
  valueIntent,
  onShowAnother,
  onTag,
  // v2 no-match props (only used when pick is null)
  noMatch,
  alternatives,
  rawQuery,
  area,
  onRefine,
  onShowLiveliest,
  onPickAlternative,
}) {
  // Track hero-photo load failure — Google photo URLs (gps-cs-s/...) expire and
  // 404, which would leave the hero as an empty box. On error we fall back to
  // the branded gradient. Hook must run before any early return (rules-of-hooks).
  const [photoFailed, setPhotoFailed] = useState(false)

  // ── No-match empty state ──────────────────────────────────────────────
  if (!pick && noMatch) {
    return (
      <article
        data-testid="rec-card"
        data-state="no-match"
        className="relative surface overflow-hidden"
      >
        {/* Sticker rail across the top — magenta accent, brutal */}
        <div className="relative px-5 pt-6 pb-3 flex items-center gap-3 flex-wrap">
          <span
            className="sticker bg-magenta text-canvas"
            style={{ '--sticker-tilt': '-5deg' }}
          >
            ↺ no strong match
          </span>
          <span className="font-mono text-micro uppercase tracking-[0.16em] text-cream-dim">
            honest mode · on
          </span>
        </div>

        {/* Magenta accent stroke divider */}
        <div aria-hidden className="mx-5 h-px bg-gradient-to-r from-magenta via-magenta/60 to-transparent" />

        <div className="px-5 pt-6 pb-7 stagger">
          {/* The honest headline — lowercase display */}
          <h2 className="display text-h1 tight leading-[0.95] mt-0 lowercase">
            {noMatch.headline}
          </h2>

          {/* Subline — smaller, mono, cream-muted */}
          <p className="mt-4 text-caption font-mono uppercase tracking-[0.14em] text-cream-muted leading-relaxed">
            {noMatch.subline}
          </p>

          {/* Echoed query — so the user knows we heard them */}
          {rawQuery && (
            <p className="mt-5 font-mono text-micro uppercase tracking-[0.16em] text-cream-dim">
              ↑ from your search · &ldquo;{rawQuery}&rdquo;
            </p>
          )}

          {/* Alternative mini-chips — horizontal stack */}
          {alternatives?.length > 0 && (
            <div className="mt-6">
              <p className="font-mono text-micro uppercase tracking-[0.18em] text-cream-dim mb-3">
                closest matches anyway →
              </p>
              <div className="flex flex-wrap gap-2">
                {alternatives.slice(0, 3).map((alt) => (
                  <button
                    key={alt.slug}
                    onClick={() => onPickAlternative?.(alt)}
                    className="min-h-[44px] px-3 rounded-pill bg-canvas-700 hover:bg-canvas-600 border border-canvas-500 hover:border-magenta text-cream-muted hover:text-cream text-caption font-mono uppercase tracking-[0.12em] transition flex items-center gap-2"
                  >
                    <span className="text-cream">{alt.name}</span>
                    {alt.rating != null && (
                      <span className="opacity-60 flex items-center gap-0.5">· <Star size={10} fill="currentColor" aria-hidden /> {alt.rating.toFixed(1)}</span>
                    )}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Primary CTA — refine */}
          <button
            onClick={onRefine}
            data-testid="refine-search"
            className="btn-pill mt-8 w-full bg-flame text-canvas hover:bg-flame-500 shadow-glow-flame text-lg"
          >
            refine my search →
          </button>

          {/* Secondary CTA — show liveliest in <area> */}
          <button
            onClick={onShowLiveliest}
            data-testid="show-liveliest"
            className="mt-3 w-full min-h-[48px] rounded-card bg-canvas-700 hover:bg-canvas-600 border border-canvas-500 hover:border-cyan text-cream-muted hover:text-cream transition flex items-center justify-center gap-2 px-3"
          >
            <span className="text-lg">↯</span>
            <span className="text-caption font-mono uppercase tracking-[0.16em] text-center">
              show me the liveliest spots
              {area ? <> in <span className="text-cream">{area}</span></> : <> nearby</>}
            </span>
          </button>
        </div>
      </article>
    )
  }

  // ── Normal "we have a pick" state ─────────────────────────────────────
  if (!pick) return null

  // Best Value (2026-06-03): show the 🪙 paisa-vasool sticker only when the
  // query was a value query AND this pick is genuinely a value/mid-tier place.
  const showValueBadge =
    !!valueIntent && ['value', 'mid'].includes(pick.priceBand)

  const gradientBg = PLACEHOLDER_GRADIENTS[(pick.name || '').length % PLACEHOLDER_GRADIENTS.length]
  const showPhoto = pick.photoUrl && !photoFailed
  const heroBg = showPhoto ? `url("${pick.photoUrl}")` : gradientBg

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

        {/* Hidden load probe — the hero is a CSS background, which fails
            silently when a Google photo URL 404s. This zero-size img surfaces
            that error so we can swap heroBg to the gradient fallback. */}
        {showPhoto && (
          <img
            src={pick.photoUrl}
            alt=""
            aria-hidden
            className="absolute h-0 w-0 opacity-0 pointer-events-none"
            onError={() => setPhotoFailed(true)}
          />
        )}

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

        {/* Provenance stamps (💎 hidden gem / 🔥 famous for / ❤️ crowd favorite)
            — small badges from the recommend response. */}
        {pick.stamps?.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-1">
            {pick.stamps.map((s, i) => (
              <span key={i} className="text-micro font-mono px-1.5 py-0.5 rounded-full bg-canvas-700 border border-canvas-500 text-cream-muted">{s}</span>
            ))}
          </div>
        )}

        {/* Rating + price — tight sticker row */}
        <div className="mt-4 flex flex-wrap items-center gap-2">
          {pick.rating != null && (
            <span
              className="sticker bg-canvas-600 text-cream inline-flex items-center gap-1"
              style={{ '--sticker-tilt': '-2deg' }}
            >
              <Star size={12} fill="currentColor" aria-hidden /> {pick.rating?.toFixed(1)}{' '}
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
          {showValueBadge && (
            <span
              data-testid="paisa-vasool-badge"
              className="sticker bg-canvas text-acid border border-acid/60"
              style={{ '--sticker-tilt': '-3deg' }}
            >
              <IndianRupee size={11} aria-hidden /> paisa vasool
            </span>
          )}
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

        {/* Dietary / allergen safety captions — only rendered when present */}
        {pick.confirmDietary && (
          <p className="mt-4 text-micro text-flame leading-snug flex items-center gap-1">
            <AlertTriangle size={11} aria-hidden /> {pick.confirmDietary}
          </p>
        )}
        {pick.allergenConfirm && (
          <p className="mt-2 text-micro text-flame leading-snug flex items-center gap-1">
            <AlertTriangle size={11} aria-hidden /> {pick.allergenConfirm}
          </p>
        )}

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
