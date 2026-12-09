// PlaceCard — full-card presentation for the horizontal ResultRail.
//
// Accepts two overlapping pick shapes:
//   Rail shape   { slug, name, area, rating, reviews, distanceKm, priceTier,
//                  evidenceChips, bookingUrls? }
//   API shape    { slug, name, area, rating, reviewCount, distanceKm, priceBand,
//                  cuisines, perHeadInr, signatureDishes, whyLine, stamps,
//                  photoUrl, bookingUrls, confirmDietary, allergenConfirm }
//
// The two shapes map gracefully:
//   rating       — used as-is from both
//   review count — `reviews` (rail) or `reviewCount` (API)
//   price tier   — `priceTier` number (rail) or `priceBand` string (API)
//   evidence     — `evidenceChips[]` rendered as small chips (rail only)
//
// Action row reuses buildCardActions + markGoing / notify from ConciergeCard.
// distanceKm renders ALWAYS when present (under 1 km → meters, ≥ 1 km → "x.x km").
// Size: w-[72vw] max-w-[300px] — narrow enough that the NEXT card visibly
// peeks (~25vw) so the rail reads as scrollable (live-test ask 2026-06-11).
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { track } from '../../lib/track'
import { buildCardActions } from './cardActions'
import { ACTION_ICONS, stampParts } from './actionIcons'
import { Sparkles, Users, CalendarCheck, Check, MapPin, Star, Utensils, ThumbsDown, AlertTriangle } from 'lucide-react'
import { formatDistance } from '../../lib/distance'
import ShareStorySheet from './ShareStorySheet'
import { markGoing } from '../../lib/intent'
import { notify } from '../../lib/notifications'

const PLACEHOLDER_GRADIENTS = [
  'linear-gradient(135deg, #ff007a 0%, #ea580c 60%, #c4ff00 120%)',
  'linear-gradient(150deg, #00d9ff 0%, #ff007a 80%)',
  'linear-gradient(220deg, #ea580c 0%, #ff007a 60%, #00d9ff 110%)',
  'linear-gradient(160deg, #c4ff00 0%, #00d9ff 50%, #ff007a 110%)',
]

const PRICE_MARK = { value: '₹', mid: '₹₹', premium: '₹₹₹' }

// Map a numeric priceTier (1/2/3) or a priceBand string to a display string.
function priceMark(priceTier, priceBand) {
  if (priceBand) return PRICE_MARK[priceBand] || '₹₹'
  if (priceTier != null) return '₹'.repeat(Math.min(Math.max(priceTier, 1), 3))
  return null
}

export function PlaceCard({ pick, onReject, source = 'rail', hero = false }) {
  const nav = useNavigate()
  const [shareOpen, setShareOpen] = useState(false)
  const [going, setGoing] = useState(false)
  const [imgError, setImgError] = useState(false)

  if (!pick) return null

  // Normalise field names across rail shape vs. API shape
  const reviewCount = pick.reviewCount ?? pick.reviews ?? null
  const priceLabel = priceMark(pick.priceTier, pick.priceBand)
  const showPhoto = pick.photoUrl && !imgError
  const placeholderBg = PLACEHOLDER_GRADIENTS[(pick.name || '').length % PLACEHOLDER_GRADIENTS.length]
  const distLabel = formatDistance(pick.distanceKm)

  const openDetail = () => {
    track('rail_pick_tap', { restaurantId: pick.slug, area: pick.area, source })
    nav(`/r/${pick.slug}`)
  }

  const onAction = (a) => track(a.ev, { restaurantId: pick.slug, area: pick.area })
  const actions = buildCardActions(pick.bookingUrls || {})

  const meta = [pick.area, pick.cuisines?.slice(0, 2).join(', '), pick.perHeadInr ? `~₹${pick.perHeadInr}` : null]
    .filter(Boolean).join(' · ')

  const DirectionsIcon = ACTION_ICONS.directions

  return (
    <>
      <div
        className={hero
          ? "w-full rounded-2xl bg-canvas-700 overflow-hidden flex flex-col"
          : "w-[72vw] max-w-[300px] h-[480px] shrink-0 snap-center rounded-2xl bg-canvas-700 overflow-hidden flex flex-col"}
        style={{ border: hero ? '1px solid rgba(124,255,178,0.55)' : '1px solid rgba(124,255,178,0.3)' }}
      >
        <button onClick={openDetail} className="text-left w-full flex-1 min-h-0 overflow-hidden transition-transform active:scale-[0.98]">
          {showPhoto ? (
            <img
              src={pick.photoUrl}
              alt={pick.name}
              loading="lazy"
              onError={() => setImgError(true)}
              className={hero ? "w-full h-44 object-cover" : "w-full h-36 object-cover"}
            />
          ) : (
            <div
              aria-hidden
              className={hero ? "w-full h-44 flex items-center justify-center" : "w-full h-36 flex items-center justify-center"}
              style={{ background: placeholderBg }}
            >
              <span className="display text-3xl text-canvas/80 select-none">
                {(pick.name || '?').charAt(0).toUpperCase()}
              </span>
            </div>
          )}
          {/* ── Deterministic content skeleton ──────────────────────────────
              Uniform-height cards must truncate at the CONTENT level (line
              clamps, item caps, ellipsis) — never at the pixel level. Every
              slot has a bounded worst case; the stack sums under the card
              height by construction, so nothing can ever be sliced mid-
              element (the bug this replaces: a stamps row cut in half). */}
          <div className="px-4 pt-3">
            {/* name — up to 2 lines */}
            <p className="text-cream font-medium leading-tight line-clamp-2">{pick.name}</p>
            {/* area · cuisines · price-per-head — 1 line */}
            {meta && <p className="font-mono text-micro text-cream-dim mt-0.5 truncate tabular-nums">{meta}</p>}
            {/* THE fact line: distance · rating · price band — 1 line, one register.
                tabular-nums keeps the figures aligned and stops the row shimmying. */}
            {(distLabel || pick.rating != null || priceLabel) && (
              <p className="font-mono text-micro mt-1 truncate flex items-center gap-1 flex-wrap tabular-nums">
                {distLabel && <span className="text-acid flex items-center gap-0.5"><MapPin size={11} aria-hidden /> {distLabel}</span>}
                {distLabel && (pick.rating != null || priceLabel) && <span className="text-cream-dim"> · </span>}
                {pick.rating != null && (
                  <span className="text-cream-dim flex items-center gap-0.5"><Star size={11} fill="currentColor" aria-hidden /> {pick.rating}{reviewCount ? ` (${reviewCount})` : ''}</span>
                )}
                {pick.rating != null && priceLabel && <span className="text-cream-dim"> · </span>}
                {priceLabel && <span className="text-cream-dim">{priceLabel}</span>}
              </p>
            )}
            {/* signature dishes — 1 line */}
            {pick.signatureDishes?.length > 0 && (
              <p className="text-caption text-cream mt-1.5 line-clamp-1 flex items-center gap-1"><Utensils size={11} aria-hidden />{pick.signatureDishes.join(' · ')}</p>
            )}
            {/* why line — up to 2 lines */}
            {pick.whyLine && (
              <p className="text-caption text-cream-dim mt-1 italic line-clamp-2">"{pick.whyLine}"</p>
            )}
            {/* badges — ONE no-wrap row (stamps + evidence chips merged),
                swipeable sideways; pills never wrap or slice */}
            {(pick.evidenceChips?.length > 0 || pick.stamps?.length > 0) && (
              <div className="flex gap-1.5 mt-2 overflow-x-auto whitespace-nowrap [scrollbar-width:none]">
                {(pick.evidenceChips || []).map((chip, i) => (
                  <span
                    key={`e${i}`}
                    className="shrink-0 rounded-pill bg-canvas text-acid text-micro font-mono uppercase tracking-[0.10em] px-2 py-0.5"
                    style={{ border: '1px solid rgba(124,255,178,0.4)' }}
                  >
                    {chip}
                  </span>
                ))}
                {(pick.stamps || []).map((st, i) => {
                  const { Icon, text } = stampParts(st)
                  return (
                    <span key={`s${i}`} className="stamp shrink-0">
                      {Icon && <Icon size={12} strokeWidth={2} aria-hidden />}
                      {text}
                    </span>
                  )
                })}
              </div>
            )}
            {/* dietary/allergen — safety nudges, 1 line each */}
            {pick.confirmDietary && (
              <p className="text-micro text-flame mt-1 leading-snug line-clamp-1 flex items-center gap-1"><AlertTriangle size={11} aria-hidden />{pick.confirmDietary}</p>
            )}
            {pick.allergenConfirm && (
              <p className="text-micro text-flame mt-1 leading-snug line-clamp-1 flex items-center gap-1"><AlertTriangle size={11} aria-hidden /> {pick.allergenConfirm}</p>
            )}
          </div>
        </button>

        {/* Action row — ONE swipeable line, pinned to the card bottom. A
            fixed-height action area is what keeps every card the same size
            without clipping content (wrap mode stacked up to 4 rows). The
            right-edge mask fades the last chip so the overflow reads as
            'swipe for more', not a clipped/broken row. */}
        <div
          className="flex gap-1.5 px-4 py-3 mt-auto shrink-0 overflow-x-auto whitespace-nowrap [scrollbar-width:none]"
          style={{
            maskImage: 'linear-gradient(to right, #000 88%, transparent)',
            WebkitMaskImage: 'linear-gradient(to right, #000 88%, transparent)',
          }}
        >
          <button
            onClick={() => {
              if (going) return
              setGoing(true)
              track('im_going', { restaurantId: pick.slug, area: pick.area, source })
              markGoing(pick.slug, pick.name, pick.area)
              notify({
                type: 'activity',
                title: `nice — going to ${pick.name}`,
                body: "we’ll check in after so you can tell us how it was.",
                toast: true,
              })
            }}
            disabled={going}
            className="chip chip-action chip--accent chip--acid shrink-0"
          >
            {going
              ? <Check size={15} strokeWidth={2.4} aria-hidden />
              : <CalendarCheck size={15} strokeWidth={2} aria-hidden />}
            {going ? 'going' : "i’m going"}
          </button>

          {/* Directions is always present (falls back to a Google Maps search for the name+area) */}
          {actions.length > 0 ? (
            actions.map(a => {
              const Icon = ACTION_ICONS[a.iconKey]
              return (
                <a
                  key={a.key}
                  href={a.href}
                  onClick={() => onAction(a)}
                  {...(a.ext ? { target: '_blank', rel: 'noreferrer' } : {})}
                  className={`chip chip-action shrink-0${a.key === 'call' ? ' chip--cyan chip--accent' : ''}`}
                >
                  {Icon && <Icon size={15} strokeWidth={2} aria-hidden />}
                  {a.label}
                </a>
              )
            })
          ) : (
            /* Fallback Directions when no bookingUrls at all — synthesise a Google Maps search */
            <a
              href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${pick.name} ${pick.area || ''}`)}`}
              target="_blank"
              rel="noreferrer"
              className="chip chip-action shrink-0"
            >
              {DirectionsIcon && <DirectionsIcon size={15} strokeWidth={2} aria-hidden />}
              Directions
            </a>
          )}

          <button
            onClick={() => {
              track('story_share_open', { slug: pick.slug, source })
              setShareOpen(true)
            }}
            className="chip chip-action chip--flame chip--accent shrink-0"
          >
            <Sparkles size={15} strokeWidth={2} aria-hidden />
            share to story
          </button>
          <button
            onClick={() => {
              track('group_start', { source: `${source}_card`, slug: pick.slug })
              nav('/group/new', { state: { area: pick.area } })
            }}
            className="chip chip-action chip--magenta chip--accent shrink-0"
          >
            <Users size={15} strokeWidth={2} aria-hidden />
            ask the group
          </button>
        </div>

        {/* "not this" — negative signal, always rendered so the rail always has it */}
        <div className="px-4 pb-3 -mt-1">
          <button
            type="button"
            aria-label="not this"
            onClick={() => {
              track('rail_reject', { restaurantId: pick.slug, source })
              onReject?.(pick)
            }}
            className="text-micro font-mono uppercase tracking-[0.12em] text-cream-dim hover:text-cream transition-colors flex items-center gap-1"
          >
            <ThumbsDown size={12} aria-hidden /> not this
          </button>
        </div>
      </div>

      <ShareStorySheet
        open={shareOpen}
        onClose={() => setShareOpen(false)}
        doc={pick}
      />
    </>
  )
}
