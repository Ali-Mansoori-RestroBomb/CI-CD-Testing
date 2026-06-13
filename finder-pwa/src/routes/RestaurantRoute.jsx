// RestaurantRoute — full detail page at /r/:slug. Pulls the full FinderRestaurant
// doc via GET /finder/restaurant/:slug. Acts as the destination of:
//   • "i'm going →" from RecommendationCard
//   • backup chips
//   • shared vibe-card deep links
//
// Sub-flow: tap "i went here" → VibeTagPrompt → submit → score++ →
// VibeCard with Web Share API.

import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useParams, useLocation, useSearchParams } from 'react-router-dom'
import { useFinderAPI } from '../hooks/useFinderAPI'
import { useFinderSession } from '../context/FinderSessionContext'
import { useScore } from '../hooks/useScore'
import { useFinderAuth } from '../hooks/useFinderAuth'
import { VibeTagPrompt } from '../components/finder/VibeTagPrompt'
import { VibeCard } from '../components/finder/VibeCard'
import { PhotoGallery } from '../components/finder/PhotoGallery'
import { LoginPrompt, isDismissed } from '../components/finder/LoginPrompt'
import ShareStorySheet from '../components/finder/ShareStorySheet'
import { ACTION_ICONS } from '../components/finder/actionIcons'
import { Sparkles, Star, Martini, Music, Leaf, Volume2, Users, Check } from 'lucide-react'
import { notify } from '../lib/notifications'
import { confirmVisit } from '../lib/intent'
import { track } from '../lib/track'

const PRICE_MARK = { value: '₹', mid: '₹₹', premium: '₹₹₹' }
const DAY_ORDER = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']

const DAYS_SHORT = { Monday:'Mon', Tuesday:'Tue', Wednesday:'Wed', Thursday:'Thu', Friday:'Fri', Saturday:'Sat', Sunday:'Sun' }

export default function RestaurantRoute() {
  const { slug } = useParams()
  const { state: navState } = useLocation()
  const api = useFinderAPI()
  const { state: session } = useFinderSession()
  const score = useScore()
  const nav = useNavigate()

  const { user } = useFinderAuth()

  const [doc, setDoc] = useState(null)
  const [phase, setPhase] = useState('loading')  // loading | detail | tag | shared | error
  const [picked, setPicked] = useState(null)
  const [submitting, setSubmitting] = useState(false)
  const [showLogin, setShowLogin] = useState(false)
  const [shareOpen, setShareOpen] = useState(false)
  const loginTimerRef = useRef(null)

  // Close-the-loop check-in: arriving from the "did you go?" push (?checkin=1)
  // shows a "did you make it?" prompt that routes into the tag flow.
  const [searchParams] = useSearchParams()
  const [checkinDone, setCheckinDone] = useState(false)
  const wantsCheckin = searchParams.get('checkin') === '1' && !checkinDone

  useEffect(() => {
    let alive = true
    api.get(`/restaurant/${slug}`)
      .then((d) => {
        if (!alive) return
        setDoc(d)
        setPhase('detail')
        track('restaurant_viewed', {
          restaurantId: slug, area: d?.area, cuisines: d?.cuisines,
          recId: navState?.recId, source: navState?.recId ? 'recommend' : 'direct',
        })
      })
      .catch(() => alive && setPhase('error'))
    return () => { alive = false }
  }, [api, slug])

  const enriched = doc?.attributes || {}
  // Deep-dive review synthesis (folded enrichment; null until the v7 run). Read
  // once and guard every access — the page must render fine when this is null.
  const rs = doc?.reviewSynthesis || null
  // "what to order" fallback chain: synthesis dishes → must_try_dish + signature_dishes chips.
  const fallbackDishes = (enriched.must_try_dish ? [enriched.must_try_dish] : [])
    .concat(enriched.signature_dishes || [])
    .slice(0, 6)
  // A4 (EXPOSURE-1): the detail endpoint now returns a whitelisted `google`
  // sub-object (no raw sources/placeId/enrichment internals). Fall back to the
  // legacy sources.google shape for safety during rollout.
  const google = doc?.google || doc?.sources?.google || {}
  const tagAccents = useMemo(() => (enriched.ambience || []).slice(0, 5), [enriched.ambience])

  // B1 Action Sheet — render from the backend-computed bookingUrls (audit H5:
  // the backend ships tel/directions/zomato/eazydiner/whatsapp but the PWA
  // was ignoring them). Buttons whose URL is null are hidden. Smart ordering:
  // Call first when available; EazyDiner only surfaced for premium places.
  const actions = useMemo(() => {
    const bk = doc?.bookingUrls || {}
    const out = []
    if (bk.tel) out.push({ key: 'call', ev: 'action_call', href: bk.tel, iconKey: 'call', label: 'call', primary: true, tilt: 3 })
    if (bk.directions) out.push({ key: 'dir', ev: 'action_directions', href: bk.directions, ext: true, iconKey: 'directions', label: 'directions', tilt: -1 })
    // Ground-truth Google deep-links (order/reserve/menu) — high-value, surfaced
    // near the top. Absent fields are null, so the buttons stay hidden.
    if (bk.order_online) out.push({ key: 'order', ev: 'action_order_online', href: bk.order_online, ext: true, iconKey: 'order', label: 'order online', tilt: 2 })
    if (bk.reserve) out.push({ key: 'reserve', ev: 'action_reserve', href: bk.reserve, ext: true, iconKey: 'reserve', label: 'reserve', tilt: -2 })
    if (bk.menu) out.push({ key: 'menu', ev: 'action_menu', href: bk.menu, ext: true, iconKey: 'menu', label: 'menu', tilt: 1 })
    const zomato = bk.zomato || bk.zomato_search
    if (zomato) out.push({ key: 'zomato', ev: 'action_zomato', href: zomato, ext: true, iconKey: 'zomato', label: 'zomato', tilt: 2 })
    const eazy = bk.eazydiner || bk.eazydiner_search
    if (doc?.priceBand === 'premium' && eazy)
      out.push({ key: 'eazy', ev: 'action_eazydiner', href: eazy, ext: true, iconKey: 'eazy', label: 'eazydiner', tilt: -2 })
    if (bk.whatsapp_share)
      out.push({ key: 'share', ev: 'action_whatsapp_share', href: bk.whatsapp_share, ext: true, iconKey: 'share', label: 'share', tilt: 2, onShare: true })
    if (google?.website)
      out.push({ key: 'web', ev: 'action_website', href: google.website, ext: true, iconKey: 'website', label: 'website', tilt: -1 })
    return out
  }, [doc])

  // Action-sheet tap → analytics (+ first-party share signal for WhatsApp).
  function onAction(a) {
    track(a.ev, { restaurantId: slug, area: doc?.area })
    if (a.onShare) fireShareFeedback()
  }

  // WhatsApp share is also a first-party signal (+2). Fire-and-forget so a
  // failed write never blocks the outbound share link.
  function fireShareFeedback() {
    api.post('/feedback', {
      recId: navState?.recId,
      restaurantId: slug,
      occasion: session.draft.occasion || 'friends',
      type: 'share',
    }).then(() => score.refresh()).catch(() => {})
  }

  async function submitTag(tagKey) {
    setSubmitting(true)
    track('i_went_here', { restaurantId: slug, area: doc?.area, vibeTag: tagKey })
    confirmVisit(slug, true, tagKey, doc?.name)   // close the intent loop: went + tag
    setCheckinDone(true)
    try {
      const result = await api.post('/feedback', {
        recId: navState?.recId,
        restaurantId: slug,
        occasion: session.draft.occasion || 'friends',
        type: 'tag',
        vibeTag: tagKey,
      })
      setPicked(tagKey)
      score.refresh()
      setPhase('shared')
      notify({
        type: 'activity',
        title: `tagged ${doc?.name || 'this place'} · +1`,
        body: `noted — we’ll surface more spots like ${doc?.name || 'this'}.`,
        link: '/me',
      })
      maybeScheduleLoginPrompt()
    } catch (e) {
      // Even if the backend write fails (RLS, etc.), show the celebration —
      // failure is invisible to the user, retry happens on next session.
      console.warn('feedback POST failed', e)
      setPicked(tagKey)
      setPhase('shared')
      maybeScheduleLoginPrompt()
    } finally {
      setSubmitting(false)
    }
  }

  function maybeScheduleLoginPrompt() {
    if (user) return               // already signed in
    if (isDismissed()) return      // user dismissed within 30 days
    // Let the celebration land first, then slide the modal in.
    loginTimerRef.current = setTimeout(() => setShowLogin(true), 1200)
  }

  // Clean up any pending timer on unmount.
  useEffect(() => () => { clearTimeout(loginTimerRef.current) }, [])

  // ────────────────────────────── LOADING / ERROR
  if (phase === 'loading') {
    return (
      <section className="stage flex items-center justify-center px-5">
        <p className="display text-h1 text-cream-muted">loading…</p>
      </section>
    )
  }
  if (phase === 'error' || !doc) {
    return (
      <section className="stage flex flex-col items-center justify-center px-5 text-center">
        <p className="display text-h1 text-magenta">not found</p>
        <p className="mt-3 text-lead text-cream-muted">we couldn&apos;t load this place.</p>
        <button
          onClick={() => nav('/')}
          className="mt-7 btn-pill bg-cream text-canvas hover:bg-cream-200"
        >
          back home →
        </button>
      </section>
    )
  }

  // ────────────────────────────── DETAIL
  return (
    <section className={`stage flex flex-col ${phase === 'detail' ? 'pb-36' : 'pb-12'}`}>
      {/* Hero photo — slightly shorter on phone to leave room for content. The
          title lives OUTSIDE the clipped photo box (below) so its lower half is
          never cut off by the box's overflow-hidden. */}
      <div className="relative">
        <div className="relative h-72 sm:h-96 overflow-hidden">
          <div
            className="absolute inset-0 bg-cover bg-center"
            style={{
              backgroundImage: google?.photoUrls?.[0]
                ? `url("${google.photoUrls[0]}")`
                : 'linear-gradient(135deg, #ff007a 0%, #ea580c 50%, #c4ff00 120%)',
            }}
          />
          <span aria-hidden className="absolute inset-x-0 top-0 h-24 bg-gradient-to-b from-canvas/60 to-transparent" />
          <span aria-hidden className="absolute inset-x-0 bottom-0 h-56 bg-gradient-to-b from-transparent via-canvas-900/85 to-canvas-900" />
          <span aria-hidden className="absolute inset-0 bg-grain-dark opacity-50 mix-blend-overlay" />

          <button
            onClick={() => nav(-1)}
            className="absolute top-4 left-4 min-h-[44px] px-3 rounded-chip bg-canvas/80 backdrop-blur text-cream font-mono text-caption uppercase tracking-[0.18em] hover:bg-canvas flex items-center"
          >
            ← back
          </button>
        </div>

        {/* Title block bleeding the photo edge — sibling of the clip box, so it
            overhangs freely without being cropped. */}
        <div className="absolute -bottom-5 left-0 right-0 px-5 stagger">
          <span
            className="sticker bg-acid text-canvas inline-flex mb-3"
            style={{ '--sticker-tilt': '-3deg' }}
          >
            <Star size={10} fill="currentColor" aria-hidden /> {google.rating?.toFixed(1) || '—'} ({(google.reviewCount || 0).toLocaleString('en-IN')})
          </span>
          <h1 className="display text-h1 sm:text-mega tight text-cream leading-[0.95] max-w-xl"
              style={{ textShadow: '0 2px 18px rgba(0,0,0,0.92), 0 1px 4px rgba(0,0,0,0.95)' }}>
            {doc.name}
          </h1>
        </div>
      </div>

      <div className="relative z-10 max-w-xl mx-auto w-full px-5 pt-9">
        {/* Meta row */}
        <p className="text-caption font-mono uppercase tracking-[0.16em] text-cream-muted">
          {doc.area}
          {doc.cuisines?.length > 0 && (
            <>
              <span className="mx-2 text-cream-dim">·</span>
              {doc.cuisines.slice(0, 3).join(' · ')}
            </>
          )}
        </p>

        <div className="mt-4 flex flex-wrap items-center gap-2">
          <span
            className="sticker bg-canvas-700 text-cream"
            style={{ '--sticker-tilt': '-2deg' }}
          >
            {PRICE_MARK[doc.priceBand] || '₹₹'}
            {google.priceRange ? ` · ${google.priceRange}` : ''}
          </span>
          {actions.map((a) => {
            const Icon = ACTION_ICONS[a.iconKey]
            return (
              <a
                key={a.key}
                href={a.href}
                target={a.ext ? '_blank' : undefined}
                rel={a.ext ? 'noopener noreferrer' : undefined}
                onClick={() => onAction(a)}
                className={`sticker !py-2 !px-3 inline-flex items-center gap-1.5 ${a.primary ? 'bg-cyan text-canvas' : 'bg-canvas-700 text-cream'}`}
                style={{ '--sticker-tilt': `${a.tilt}deg` }}
              >
                {Icon && <Icon size={14} strokeWidth={2.25} aria-hidden />}
                {a.label}
              </a>
            )
          })}
          <button
            onClick={() => {
              track('story_share_open', { slug, source: 'detail' })
              setShareOpen(true)
            }}
            className="sticker !py-2 !px-3 inline-flex items-center gap-1.5 bg-flame text-canvas"
            style={{ '--sticker-tilt': '2deg' }}
          >
            <Sparkles size={14} strokeWidth={2.25} aria-hidden />
            share to story
          </button>
        </div>

        {/* Vibe attributes (from LLM enrichment) */}
        {tagAccents.length > 0 && (
          <div className="mt-7">
            <p className="text-micro font-mono uppercase tracking-[0.22em] text-cream-dim mb-3">
              ↓ vibe — extracted from {google.reviewCount?.toLocaleString('en-IN') || '?'} reviews
            </p>
            <div className="flex flex-wrap gap-2">
              {tagAccents.map((v) => (
                <span
                  key={v}
                  className="px-3 py-1.5 rounded-chip bg-canvas-700 text-cream text-caption capitalize"
                  style={{ border: '1px solid rgba(255,0,122,0.35)' }}
                >
                  {v}
                </span>
              ))}
              {enriched.bar && <Pill><Martini size={12} aria-hidden /> bar</Pill>}
              {enriched.live_music && <Pill><Music size={12} aria-hidden /> live music</Pill>}
              {enriched.outdoor && <Pill><Leaf size={12} aria-hidden /> outdoor</Pill>}
              {enriched.noise_level && <Pill><Volume2 size={12} aria-hidden /> {enriched.noise_level}</Pill>}
              {enriched.group_friendly && <Pill><Users size={12} aria-hidden /> group-friendly</Pill>}
            </div>
            {enriched.enrichment?.confidence != null && (
              <p className="mt-3 font-mono text-micro uppercase tracking-[0.18em] text-cream-dim">
                ↪ confidence {Math.round(enriched.enrichment.confidence * 100)}%
              </p>
            )}
          </div>
        )}

        {/* Description */}
        {google.description && (
          <div className="mt-7">
            <p className="text-micro font-mono uppercase tracking-[0.22em] text-cream-dim mb-2">
              ↓ what google says
            </p>
            <p className="text-lead text-cream-muted leading-snug">
              {google.description}
            </p>
          </div>
        )}

        {/* ── Deep-dive: What to order — synthesis dishes first, enrichment chips as fallback */}
        {(rs?.whatToOrder?.length > 0 || fallbackDishes.length > 0) && (
          <div className="mt-7">
            <p className="text-micro font-mono uppercase tracking-[0.22em] text-acid mb-3">
              ↓ what to order
            </p>
            {rs?.whatToOrder?.length > 0 ? (
              <ul className="space-y-2.5">
                {rs.whatToOrder.map((d, i) => (
                  <li key={i} className="text-lead leading-snug">
                    <span className="text-cream font-semibold">{d.dish}</span>
                    {d.why ? <span className="text-cream-muted"> — {d.why}</span> : null}
                  </li>
                ))}
              </ul>
            ) : (
              <div className="flex flex-wrap gap-2">
                {fallbackDishes.map((d, i) => (
                  <span
                    key={i}
                    className="px-3 py-1.5 rounded-chip bg-canvas-700 text-cream text-caption capitalize"
                    style={{ border: '1px solid rgba(196,255,0,0.35)' }}
                  >
                    {d}
                  </span>
                ))}
              </div>
            )}
          </div>
        )}

        {/* ── Deep-dive: What people say — distilled synthesis + Google reviews deep-link */}
        {rs?.whatPeopleSay && (
          <div className="mt-7">
            <p className="text-micro font-mono uppercase tracking-[0.22em] text-acid mb-3">
              ↓ what people say
            </p>
            <p className="text-lead text-cream-muted leading-snug">
              {rs.whatPeopleSay}
            </p>
            <p className="mt-2 text-caption font-mono uppercase tracking-[0.16em] text-cream-dim">
              — distilled from {(rs.basedOnReviewCount || google.reviewCount)
                ? (rs.basedOnReviewCount || google.reviewCount).toLocaleString('en-IN')
                : 'many'} reviews
            </p>
            {doc.googleReviewsUrl && (
              <a
                href={doc.googleReviewsUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => track('action_google_reviews', { restaurantId: slug, slug: doc.slug })}
                className="sticker !py-2 !px-3 bg-canvas-700 text-cream inline-flex mt-3"
                style={{ '--sticker-tilt': '-2deg' }}
              >
                read reviews on Google ↗
              </a>
            )}
          </div>
        )}

        {/* ── Deep-dive: Heads-up — subtle caveat chips */}
        {rs?.headsUp?.length > 0 && (
          <div className="mt-7">
            <p className="text-micro font-mono uppercase tracking-[0.22em] text-cream-dim mb-3">
              ↓ heads-up
            </p>
            <div className="flex flex-wrap gap-2">
              {rs.headsUp.map((h, i) => (
                <span
                  key={i}
                  className="px-3 py-1.5 rounded-chip bg-canvas-800 text-cream-muted text-caption"
                  style={{ border: '1px solid #333333' }}
                >
                  {h}
                </span>
              ))}
            </div>
          </div>
        )}

        {/* Photo gallery — 2nd through Nth photo as side-scroll rail */}
        <PhotoGallery photos={google.photoUrls} name={doc.name} />

        {/* Open hours */}
        {google.openHours && Object.keys(google.openHours).length > 0 && (
          <div className="mt-7">
            <p className="text-micro font-mono uppercase tracking-[0.22em] text-cream-dim mb-3">
              ↓ open hours
            </p>
            <div className="grid grid-cols-2 gap-x-4 gap-y-1.5">
              {DAY_ORDER.map((day) => {
                const slots = google.openHours[day]
                if (!slots) return null
                return (
                  <div key={day} className="flex items-center justify-between text-caption">
                    <span className="font-mono uppercase tracking-[0.14em] text-cream-muted">
                      {DAYS_SHORT[day]}
                    </span>
                    <span className="text-cream">
                      {Array.isArray(slots) ? slots.join(', ') : slots}
                    </span>
                  </div>
                )
              })}
            </div>
          </div>
        )}

        {/* TagPrompt / ShareCard. The detail-phase "i went here" CTA is a sticky
            bottom bar (below, outside this flow) so it stays highlighted on scroll. */}
        {phase !== 'detail' && (
        <div className="mt-10">
          {phase === 'tag' && (
            <VibeTagPrompt
              submitting={submitting}
              onSubmit={submitTag}
              onSkip={() => setPhase('detail')}
            />
          )}

          {phase === 'shared' && (
            <div className="space-y-5">
              <div
                className="surface px-5 py-6 text-center"
                style={{ animation: 'staggerIn 0.6s ease-out both' }}
              >
                <span
                  className="sticker bg-acid text-canvas mb-3 inline-flex"
                  style={{ '--sticker-tilt': '-3deg' }}
                >
                  <Check size={11} aria-hidden /> tagged · +1 to score
                </span>
                <p className="display text-h2 tight">noted.</p>
                <p className="mt-2 text-cream-muted text-caption">
                  we’ll lean your next picks toward places like {doc.name}.
                </p>
              </div>

              <VibeCard
                restaurant={{ ...doc, slug }}
                vibeTag={picked}
                onShareSuccess={() => {
                  track('vibe_card_shared', { restaurantId: slug, area: doc?.area })
                  // Fire a share feedback event (+2 to score)
                  api.post('/feedback', {
                    recId: navState?.recId,
                    restaurantId: slug,
                    occasion: session.draft.occasion || 'friends',
                    type: 'share',
                  }).then(() => score.refresh()).catch(() => {})
                }}
              />

              <div className="flex gap-3">
                <button
                  onClick={() => nav('/me')}
                  className="btn-pill flex-1 bg-canvas-700 text-cream hover:bg-canvas-600"
                >
                  see my score
                </button>
                <button
                  onClick={() => {
                    // Concrete payoff: the tag turns into a sharper next search.
                    track('tag_more_like_this', { restaurantId: slug, vibeTag: picked })
                    nav('/chat', { state: { initialQuery: `more spots like ${doc.name}` } })
                  }}
                  className="btn-pill flex-1 bg-cream text-canvas hover:bg-cream-200"
                >
                  more like this →
                </button>
              </div>
            </div>
          )}
        </div>
        )}

      </div>

      {/* Sticky CTA — stays pinned + highlighted as the diner scrolls the page. */}
      {phase === 'detail' && (
        <div className="fixed inset-x-0 bottom-0 z-40">
          <div aria-hidden className="h-10 bg-gradient-to-t from-canvas-900 via-canvas-900/85 to-transparent pointer-events-none" />
          <div className="bg-canvas-900/90 backdrop-blur-md border-t border-white/5 px-5 pt-2.5 pb-[calc(env(safe-area-inset-bottom,0px)+14px)]">
            <div className="max-w-xl mx-auto">
              {wantsCheckin ? (
                <>
                  <p className="text-cream text-center text-caption mb-2">did you make it to {doc.name}?</p>
                  <div className="flex gap-2">
                    <button
                      onClick={() => { confirmVisit(slug, false, null, doc.name); setCheckinDone(true); track('checkin_skip', { restaurantId: slug }) }}
                      className="btn-pill flex-1 bg-canvas-700 text-cream hover:bg-canvas-600">
                      not yet
                    </button>
                    <button
                      onClick={() => { track('checkin_yes', { restaurantId: slug }); setPhase('tag') }}
                      className="btn-pill flex-1 bg-flame text-canvas hover:bg-flame-500 shadow-glow-flame">
                      yes, I went →
                    </button>
                  </div>
                </>
              ) : (
                // No login gate — tagging is anonymous; login stays an optional
                // post-tag nudge for cross-device sync only.
                <button
                  onClick={() => setPhase('tag')}
                  className="btn-pill w-full bg-flame text-canvas hover:bg-flame-500 shadow-glow-flame"
                >
                  i went here · tag it →
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {showLogin && (
        <LoginPrompt onDismiss={() => setShowLogin(false)} />
      )}

      <ShareStorySheet
        open={shareOpen}
        onClose={() => setShareOpen(false)}
        doc={{ ...doc, slug }}
      />
    </section>
  )
}

function Pill({ children }) {
  return (
    <span
      className="px-3 py-1.5 rounded-chip bg-canvas-700 text-cream text-caption"
      style={{ border: '1px solid rgba(196,255,0,0.25)' }}
    >
      {children}
    </span>
  )
}
