// Rich in-chat hero card. Real data only: rating, signature dishes, a "why"
// line, photo, and a direct action row (Call / Directions / Zomato) from the
// backend's bookingUrls. Name/photo taps through to /r/:slug. The alternates
// strip renders beneath the hero.
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { track } from '../../lib/track'
import { buildCardActions } from './cardActions'
import { ACTION_ICONS, stampParts } from './actionIcons'
import { Sparkles, Users, CalendarCheck, Check, MapPin, IndianRupee, Star, Utensils, AlertTriangle, ThumbsDown } from 'lucide-react'
import { formatDistance } from '../../lib/distance'
import { ConciergeAlternates } from './ConciergeAlternates'
import ShareStorySheet from './ShareStorySheet'
import { markGoing } from '../../lib/intent'
import { notify } from '../../lib/notifications'

// Branded fallback gradients — used when a place has no photo, or when its
// Google photo URL has expired (gps-cs-s/... links 404 after a while). Picked
// deterministically off the name so the same place always gets the same vibe.
const PLACEHOLDER_GRADIENTS = [
  'linear-gradient(135deg, #ff007a 0%, #ea580c 60%, #c4ff00 120%)',
  'linear-gradient(150deg, #00d9ff 0%, #ff007a 80%)',
  'linear-gradient(220deg, #ea580c 0%, #ff007a 60%, #00d9ff 110%)',
  'linear-gradient(160deg, #c4ff00 0%, #00d9ff 50%, #ff007a 110%)',
]

export function ConciergeCard({ rec, onReject }) {
  const nav = useNavigate()
  const [shareOpen, setShareOpen] = useState(false)
  const [going, setGoing] = useState(false)
  // Track photo load failure so an expired/404'd Google URL doesn't leave a
  // broken-image icon — we swap in a branded gradient placeholder instead.
  const [imgError, setImgError] = useState(false)
  const p = rec?.pick
  if (!p) return null

  const showPhoto = p.photoUrl && !imgError
  const placeholderBg = PLACEHOLDER_GRADIENTS[(p.name || '').length % PLACEHOLDER_GRADIENTS.length]

  const openDetail = () => {
    track('concierge_pick', { restaurantId: p.slug, area: p.area })
    nav(`/r/${p.slug}`, { state: { recId: rec.recId } })
  }
  const onAction = (a) => track(a.ev, { restaurantId: p.slug, area: p.area })

  const actions = buildCardActions(p.bookingUrls || {})
  const meta = [p.area, p.cuisines?.slice(0, 2).join(', '), p.perHeadInr ? `~₹${p.perHeadInr}` : null]
    .filter(Boolean).join(' · ')
  // "1.2 km away · ~14 min walk" — only when the search carried GPS (near-me).
  const distLabel = formatDistance(p.distanceKm)
  // Best Value (2026-06-03): 🪙 badge only when the diner asked for value AND
  // this pick is genuinely a value/mid-tier place.
  const showValueBadge = !!rec?.valueIntent && ['value', 'mid'].includes(p.priceBand)

  return (
    <>
      <div className="shrink-0 self-start max-w-[92%] w-full rounded-2xl bg-canvas-700 overflow-hidden"
        style={{ border: '1px solid rgba(124,255,178,0.3)' }}>
        <button onClick={openDetail} className="text-left w-full">
          {showPhoto ? (
            <img src={p.photoUrl} alt={p.name} loading="lazy"
              onError={() => setImgError(true)}
              className="w-full h-32 object-cover" />
          ) : (
            <div
              aria-hidden
              className="w-full h-32 flex items-center justify-center"
              style={{ background: placeholderBg }}
            >
              <span className="display text-3xl text-canvas/80 select-none">
                {(p.name || '?').charAt(0).toUpperCase()}
              </span>
            </div>
          )}
          <div className="px-4 pt-3">
            {/* Tier label (e.g. "our top 5" / "more — our top 10") — a subtle
                accent line above the name when the response carries it. */}
            {rec?.tierLabel && (
              <p className="text-micro font-mono uppercase tracking-[0.12em] text-acid mb-0.5">{rec.tierLabel}</p>
            )}
            <p className="text-cream font-medium leading-tight">{p.name}</p>
            <p className="font-mono text-micro text-cream-dim mt-0.5">{meta}</p>
            {distLabel && (
              <p className="font-mono text-micro text-acid mt-0.5 flex items-center gap-1"><MapPin size={11} aria-hidden /> {distLabel}</p>
            )}
            {showValueBadge && (
              <span
                data-testid="paisa-vasool-badge"
                className="inline-block mt-1.5 rounded-pill bg-canvas text-acid text-micro font-mono uppercase tracking-[0.12em] px-2 py-0.5"
                style={{ border: '1px solid rgba(124,255,178,0.6)' }}
              >
                <IndianRupee size={11} aria-hidden /> paisa vasool
              </span>
            )}
            {(p.rating != null) && (
              <p className="font-mono text-micro text-cream-dim mt-0.5">
                <Star size={11} fill="currentColor" aria-hidden /> {p.rating}{p.reviewCount ? ` (${p.reviewCount})` : ''}
              </p>
            )}
            {p.signatureDishes?.length > 0 && (
              <p className="text-caption text-cream mt-1 flex items-center gap-1"><Utensils size={11} aria-hidden /> {p.signatureDishes.join(' · ')}</p>
            )}
            {p.whyLine && <p className="text-caption text-cream-dim mt-1 italic">"{p.whyLine}"</p>}
            {/* Provenance stamps (💎 hidden gem / 🔥 famous for / ❤️ crowd favorite)
                — small badges from the recommend response. */}
            {p.stamps?.length > 0 && (
              <div className="flex flex-wrap gap-1.5 mt-2">
                {p.stamps.map((s, i) => {
                  const { Icon, text } = stampParts(s)
                  return (
                    <span key={i} className="stamp">
                      {Icon && <Icon size={12} strokeWidth={2} aria-hidden />}
                      {text}
                    </span>
                  )
                })}
              </div>
            )}
            {p.confirmDietary && (
              <p className="text-micro text-flame mt-1 leading-snug flex items-center gap-1"><AlertTriangle size={11} aria-hidden /> {p.confirmDietary}</p>
            )}
            {p.allergenConfirm && (
              <p className="text-micro text-flame mt-1 leading-snug flex items-center gap-1"><AlertTriangle size={11} aria-hidden /> {p.allergenConfirm}</p>
            )}
          </div>
        </button>
        <div className="flex gap-1.5 px-4 py-3 flex-wrap">
          {/* "i'm going" — the highest-value, lowest-friction signal. Anonymous,
              one tap; arms the next-day "did you go?" check-in loop. */}
          <button
            onClick={() => {
              if (going) return
              setGoing(true)
              track('im_going', { restaurantId: p.slug, area: p.area })
              markGoing(p.slug, p.name, p.area)
              notify({
                type: 'activity',
                title: `nice — going to ${p.name}`,
                body: 'we’ll check in after so you can tell us how it was.',
                toast: true,
              })
            }}
            disabled={going}
            className={`chip chip-action chip--accent ${going ? 'chip--acid' : 'chip--acid'}`}>
            {going ? <Check size={15} strokeWidth={2.4} aria-hidden /> : <CalendarCheck size={15} strokeWidth={2} aria-hidden />}
            {going ? 'going' : 'i’m going'}
          </button>
          {actions.map(a => {
            const Icon = ACTION_ICONS[a.iconKey]
            return (
              <a key={a.key} href={a.href} onClick={() => onAction(a)}
                {...(a.ext ? { target: '_blank', rel: 'noreferrer' } : {})}
                className={`chip chip-action${a.key === 'call' ? ' chip--cyan chip--accent' : ''}`}>
                {Icon && <Icon size={15} strokeWidth={2} aria-hidden />}
                {a.label}
              </a>
            )
          })}
          <button
            onClick={() => {
              track('story_share_open', { slug: p.slug, source: 'concierge' })
              setShareOpen(true)
            }}
            className="chip chip-action chip--flame chip--accent">
            <Sparkles size={15} strokeWidth={2} aria-hidden />
            share to story
          </button>
          {/* Ask the group — the B3 viral loop's front door, pre-seeded with this
              pick's area so the group form opens ready to share. */}
          <button
            onClick={() => {
              track('group_start', { source: 'concierge_card', slug: p.slug })
              nav('/group/new', { state: { area: p.area } })
            }}
            className="chip chip-action chip--magenta chip--accent">
            <Users size={15} strokeWidth={2} aria-hidden />
            ask the group
          </button>
        </div>
        {/* Subtle "not this" refinement — a negative signal + a re-pick prompt.
            Anonymous-safe (just track + a follow-up concierge message). Sits on
            its own row so it stays a ghost/text affordance, not competing with
            the primary Call / Directions actions above. */}
        {onReject && (
          <div className="px-4 pb-3 -mt-1">
            <button
              type="button"
              aria-label="Not this — show other options"
              onClick={() => onReject(p)}
              className="text-micro font-mono uppercase tracking-[0.12em] text-cream-dim hover:text-cream transition-colors">
              <ThumbsDown size={12} aria-hidden /> not this · show others
            </button>
          </div>
        )}
      </div>
      <ConciergeAlternates alternates={rec.backups} recId={rec.recId} />
      <ShareStorySheet
        open={shareOpen}
        onClose={() => setShareOpen(false)}
        doc={p}
      />
    </>
  )
}
