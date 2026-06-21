// /chat — AI Concierge. Streaming chat with inline cards + tappable chips.
import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useLocation, useSearchParams } from 'react-router-dom'
import { useConciergeStream } from '../hooks/useConciergeStream'
import { useStickToBottom } from '../hooks/useStickToBottom'
import { useViewportKeyboard } from '../hooks/useViewportKeyboard'
import { ConciergeCard } from '../components/finder/ConciergeCard'
import { MapPinPicker } from '../components/finder/MapPinPicker'
import { ResultRail } from '../components/finder/ResultRail'
import { PlaceCard } from '../components/finder/PlaceCard'
import { SearchSuggestions } from '../components/finder/SearchSuggestions'
import { ChipRow } from '../components/finder/ChipRow'
import { ContextBar } from '../components/finder/ContextBar'
import { RefineDeck } from '../components/finder/RefineDeck'
import { StarterPrompts } from '../components/finder/StarterPrompts'
import { useGeoCity } from '../hooks/useGeoCity'
import { useFinderAPI } from '../hooks/useFinderAPI'
import { track } from '../lib/track'
import { aiConsentGranted, getConsent, setConsent, hasConsent } from '../lib/consent'
import { isNearMeIntent, requestLocation, locationPermissionGranted, queryLocationPermissionState } from '../lib/geolocate'
import { isVoiceSupported, startDictation } from '../lib/voice'
import { loadConversation, saveConversation, clearConversation } from '../lib/conciergeStorage'
import { fallbackChips, isClarifyingQuestion } from '../lib/chatChips'
import { finderStorage } from '../storage/finderStorage'
import { Search, Eye, Utensils, Trash2, IndianRupee, MapPin, ThumbsDown, ArrowDown, Sparkles, Mic, Lightbulb, Flame, Dices } from 'lucide-react'
import { nextTip } from '../lib/guideway'

// Friendly, rotating "thinking" cues shown on the placeholder bubble while a
// turn is in-flight but no tokens have arrived yet — anything but a bare "…".
const STATUS_CUES = [
  'finding the perfect spot…',
  'tasting the options…',
  'scanning the area…',
]

// The seed greeting — a fresh chat (and new chat) starts here.
const GREETING = { role: 'assistant', content: "Hey — what are you in the mood for? I'll find you a spot." }

// Recovery chips shown when a search comes back empty (no_match SSE) so the
// diner is never stranded on a dead-end apology. {label, value}: the
// LABEL shows, the clean VALUE is sent as the next turn (loosen one constraint).
const RECOVERY_CHIPS = [
  { label: 'anything good here', value: 'just show me the best place here, any cuisine' },
  { label: 'forget the budget', value: 'forget the budget, show me good options' },
  { label: 'try nearby areas', value: 'try nearby areas too' },
]

// The concierge voice (LLM) emits light markdown (**bold**, *italic*, _italic_) for
// emphasis. Render it inline so the diner sees bold/italic, not raw asterisks. Builds
// React nodes (no HTML injection); streaming-safe — an unclosed '**' just shows as-is
// until its pair arrives.
export function renderRich(text) {
  if (!text || typeof text !== 'string' || !/[*_]/.test(text)) return text
  const out = []
  const re = /\*\*([^*\n]+)\*\*|\*([^*\n]+)\*|__([^_\n]+)__|_([^_\n]+)_/g
  let last = 0, m, key = 0
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index))
    const bold = m[1] != null || m[3] != null
    const inner = m[1] ?? m[2] ?? m[3] ?? m[4]
    out.push(bold ? <strong key={key++}>{inner}</strong> : <em key={key++}>{inner}</em>)
    last = re.lastIndex
  }
  if (last < text.length) out.push(text.slice(last))
  return out
}

// Human heading for a card's rail (spec §5.2 — honest tier framing).
function tierHeading(card) {
  const t = card?.tierInfo?.tier
  const area = card?.tierInfo?.area
  if (!t) return undefined
  if (t === 'trip') return 'worth the trip'
  if (t === 'nearby') return area ? `near ${area}` : 'nearby'
  return area ? `right here in ${area}` : 'right here'
}

// Reserved hero slot shown while the brain is searching, so the answer fills a
// shimmering placeholder instead of popping in (perceived-speed win). Mirrors the
// real hero's shape: tall photo block + name/meta/fact lines + an action row. The
// `aria-live` status bubble already narrates progress, so this is aria-hidden.
function SkeletonHero() {
  const pulse = 'bg-canvas-600 animate-pulse motion-reduce:animate-none'
  return (
    <div className="msg-in shrink-0 px-5" aria-hidden="true" data-testid="skeleton-hero">
      <p className="font-mono text-micro uppercase tracking-[0.12em] text-acid/50 mb-1.5">finding your spot…</p>
      <div className="w-full rounded-2xl bg-canvas-700 overflow-hidden" style={{ border: '1px solid rgba(124,255,178,0.2)' }}>
        <div className={`w-full h-44 ${pulse}`} />
        <div className="px-4 py-3 flex flex-col gap-2.5">
          <div className={`h-4 w-2/3 rounded ${pulse}`} />
          <div className={`h-3 w-1/2 rounded ${pulse}`} />
          <div className={`h-3 w-2/5 rounded ${pulse}`} />
          <div className="flex gap-1.5 mt-1">
            <div className={`h-8 w-24 rounded-pill ${pulse}`} />
            <div className={`h-8 w-16 rounded-pill ${pulse}`} />
            <div className={`h-8 w-24 rounded-pill ${pulse}`} />
          </div>
        </div>
      </div>
    </div>
  )
}

// Map a raw error message from the stream hook to friendly, specific copy.
// Network/fetch failures ("Failed to fetch", "NetworkError", "Load failed") get
// a clear connection cue; rate/budget/degraded messages are already user-facing
// (from the cost guard / 429 path) so pass them through; anything else gets a
// clear, never-bare fallback. Every mapped message implies "tap to retry".
function friendlyError(raw) {
  const msg = (raw || '').trim()
  // Browser fetch-failure shapes across engines (Chrome/Firefox/Safari).
  if (!msg || /failed to fetch|networkerror|network error|load failed|connection|reach the concierge/i.test(msg)) {
    return 'Lost connection — tap to retry'
  }
  // Already-friendly, user-facing copy from the backend (rate-limit/budget/degraded).
  // These read like full sentences (end punctuation or known phrases) — keep them.
  if (/too many|give it a sec|busy|limit|budget|capacity|degraded|try again/i.test(msg) || /[.!?…]$/.test(msg)) {
    return msg
  }
  return "Hmm, that didn't go through — tap to retry"
}

// Separate component so it can be unit-tested without the full route setup.
export function AiConsentRequired() {
  return (
    // h-full fills the App shell's <main> (header already accounted for there);
    // minHeight:0 neutralizes `.stage`'s min-height:100dvh so this doesn't
    // overflow under the app header and push content below the fold.
    <section className="stage flex flex-col h-full min-h-0" style={{ minHeight: 0 }}>
      <header className="px-5 pt-4 pb-2">
        <span className="sticker bg-acid text-canvas" style={{ '--sticker-tilt': '-2deg' }}><Sparkles size={11} aria-hidden className="inline" /> concierge</span>
      </header>
      <div className="flex-1 flex flex-col items-center justify-center gap-4 px-8 text-center">
        <p className="text-cream text-base leading-snug">
          The concierge uses AI to understand your request. Enable AI search in Settings to chat.
        </p>
        <Link to="/me" className="btn-pill bg-cream text-canvas px-6 py-2.5 text-sm">
          Go to Settings
        </Link>
      </div>
    </section>
  )
}

// Inner component owns all hooks — only rendered when ai consent is granted,
// so none of the hook calls violate rules-of-hooks.
function ConciergeChat() {
  const { send, stop, streaming, status } = useConciergeStream()
  // Composer rises above the on-screen keyboard (sets --kb-inset on <html>).
  useViewportKeyboard()
  const geo = useGeoCity()
  const navigate = useNavigate()
  const location = useLocation()
  const [searchParams] = useSearchParams()
  const { get, post } = useFinderAPI()
  const [input, setInput] = useState('')
  const [suggestions, setSuggestions] = useState([])
  const [chips, setChips] = useState([])
  // Recovery chips for an empty search (set by the no_match SSE), shown only
  // until the diner takes the next turn. Lower precedence than the LLM's own
  // chips, higher than the generic clarifying-question fallback.
  const [recoveryChips, setRecoveryChips] = useState([])
  // Whether this mount arrives with a fresh hero handoff (router state or ?q=).
  // When it does, the auto-send seeds the conversation, so we do NOT restore a
  // saved one (the new query supersedes it). Computed once at mount.
  const heroHandoffRef = useRef(
    Boolean(
      (typeof location.state?.initialQuery === 'string' && location.state.initialQuery.trim()) ||
      (typeof searchParams.get('q') === 'string' && (searchParams.get('q') || '').trim()),
    ),
  )
  // msgs: {role:'user'|'assistant', content?, card?}. On a plain /chat open (no
  // hero query) restore the persisted conversation so a refresh doesn't nuke it;
  // otherwise start from the seed greeting.
  const [msgs, setMsgs] = useState(() => {
    if (heroHandoffRef.current) return [GREETING]
    const saved = loadConversation()
    return saved && saved.length ? saved : [GREETING]
  })
  const endRef = useRef(null)
  // The scroll container (the message list). Smart auto-scroll only follows new
  // content while the user is pinned at the bottom — if they scrolled UP to read
  // an earlier card while a reply streams, they stay put (a ↓latest pill appears).
  const scrollRef = useRef(null)
  const { isAtBottom, scrollToBottom } = useStickToBottom(scrollRef)
  // Once we've done the initial open-at-bottom snap, later auto-scrolls are
  // gated on isAtBottom. A ref so strict-mode's double-effect can't double-snap.
  const didInitialScrollRef = useRef(false)
  // The card currently on screen, so the next turn can answer "is IT good for
  // kids?" — a ref because the card handler sets it mid-send and the following
  // send must read the latest value (state would be stale in the closure).
  const lastPickRef = useRef(null)
  // pick + backups of the last result card, so "what's good at <name>?" can be
  // answered about ANY of the shown places, not just the hero.
  const shownPicksRef = useRef([])
  // Coords captured by an explicit "near me" this session. Once set, every
  // follow-up turn stays proximity-aware (the GPS prompt only fires once).
  // Seeds from a location the diner pinned on the map in a past session — so a
  // GPS-blocked returning diner is immediately precise without re-pinning.
  const sessionGeoRef = useRef(finderStorage.getPinnedGeo())
  // Whether we've already fired the just-in-time location ask this session (so the
  // first food search prompts for GPS once — not on page load, not on every message).
  const locAskedRef = useRef(false)
  // Whether we've already shown the brief "location's off" note this session.
  const locNotedRef = useRef(false)
  // Map-pin picker (precise location for diners whose browser won't give us GPS).
  const [mapOpen, setMapOpen] = useState(false)
  // The location label shown to the diner (always visible): 'Near you' once GPS is
  // captured, a pinned location, else the area we're searching (last card → saved area).
  const [whereLabel, setWhereLabel] = useState(
    () => (finderStorage.getPinnedGeo() ? 'Pinned location' : (finderStorage.getArea() || null)))
  // Fire the landing-page hero query into the chat exactly once. A ref (not
  // state) so React strict-mode's double-mount can't double-send.
  const initialSentRef = useRef(false)
  // The last user text we sent — so an errored turn's "↻ retry" can resend it.
  const lastUserTextRef = useRef('')
  // Status cue for the current in-flight turn — picked once per send so it
  // doesn't flicker between cues on every re-render while we wait for tokens.
  const [statusCue, setStatusCue] = useState(STATUS_CUES[0])
  // True from the brain's 'searching' status until the result card lands — drives the
  // skeleton hero so the answer fills a reserved slot instead of popping in. Only the
  // SEARCH path emits 'searching', so a clarify/place-answer turn never shows it.
  const [awaitingResult, setAwaitingResult] = useState(false)
  // Voice dictation (Web Speech API). `listening` drives the mic's red/pulse
  // state; `stopDictationRef` holds the active session's stop() so a second tap
  // (or unmount) ends it. The mic itself is hidden entirely when unsupported.
  const [listening, setListening] = useState(false)
  const voiceSupported = isVoiceSupported()
  const stopDictationRef = useRef(null)

  useEffect(() => { track('concierge_opened', {}) }, [])

  // Restored conversation (refresh, or back from a restaurant detail): rehydrate
  // the pick context from the last card so "what's good here?" / "best dish?"
  // still answer about the places that are on screen. Mount-only.
  useEffect(() => {
    if (heroHandoffRef.current) return
    const last = [...msgs].reverse().find((m) => m?.card?.pick?.slug)
    if (!last) return
    const rec = last.card
    lastPickRef.current = { slug: rec.pick.slug, name: rec.pick.name }
    shownPicksRef.current = [
      { slug: rec.pick.slug, name: rec.pick.name },
      ...((rec.backups || []).filter((b) => b?.slug).map((b) => ({ slug: b.slug, name: b.name }))),
    ]
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Persist the conversation (debounced ~400ms) so a refresh restores it.
  // Local-only + non-PII food queries (DPDP-light) — but if analytics/ai consent
  // is revoked we skip persistence entirely. The storage layer is quota-safe and
  // size-capped (last ~20 turns); a bare seed greeting isn't worth saving.
  useEffect(() => {
    const consent = getConsent()
    // The chat needs AI consent to run at all; persisting it is local session
    // continuity (the diner's own conversation, on their device) — not analytics —
    // so it rides on that same AI consent. Skip only if AI consent is revoked.
    if (consent && !consent.ai) return
    const onlyGreeting = msgs.length <= 1
    const t = setTimeout(() => {
      if (onlyGreeting) clearConversation()
      else saveConversation(msgs)
    }, 400)
    return () => clearTimeout(t)
  }, [msgs])

  // "new chat" — forget the persisted conversation and reset to the seed
  // greeting, clearing any in-progress input / chips / suggestions.
  function newChat() {
    if (streaming) stop()
    clearConversation()
    setMsgs([GREETING])
    setInput('')
    setChips([])
    setRecoveryChips([])
    setSuggestions([])
    initialSentRef.current = true   // suppress any pending hero auto-send replay
    track('concierge_new_chat', {})
  }

  // Smart auto-scroll: snap to the latest on first paint, then on every msgs
  // change (incl. streaming token appends) ONLY follow if the user is at/near
  // the bottom. Scrolled up to re-read? They stay put + the ↓latest pill shows.
  useEffect(() => {
    if (!didInitialScrollRef.current) {
      didInitialScrollRef.current = true
      scrollToBottom('auto')   // open at the latest, no animation
      return
    }
    if (isAtBottom) scrollToBottom('smooth')
  }, [msgs, isAtBottom, scrollToBottom])

  // Safety net: clear the skeleton whenever a turn ends (clarify, no-match, error,
  // or stop) — the card handler clears it on the happy path the moment the hero lands.
  useEffect(() => { if (!streaming) setAwaitingResult(false) }, [streaming])

  // The landing hero box + vibe chips route here with the typed text as the
  // initial query (state preferred; ?q= fallback for hard-nav/share links).
  // Auto-send it once so the concierge IS the primary entry point.
  useEffect(() => {
    if (initialSentRef.current) return
    const fromState = location.state?.initialQuery
    const fromParam = searchParams.get('q')
    const initial = (typeof fromState === 'string' && fromState.trim())
      ? fromState
      : (typeof fromParam === 'string' && fromParam.trim() ? fromParam : '')
    if (!initial) return
    // Defer past React StrictMode's mount→unmount→mount (and any view-transition
    // remount) so the auto-sent stream isn't aborted by the unmount cleanup then
    // blocked by the once-guard. The cleanup clears the timer on the StrictMode
    // unmount; only the stable mount's timer survives and fires once. The guard is
    // set INSIDE the timeout (when it actually FIRES) — setting it before
    // scheduling would let mount#1's schedule+clear burn the guard, so mount#2
    // would skip and the send would be lost.
    const t = setTimeout(() => {
      if (initialSentRef.current) return
      initialSentRef.current = true
      sendMessage(initial)
      // Consume the hero handoff: strip the seed query from THIS history entry so
      // tapping into a restaurant and pressing Back doesn't re-seed — which reset
      // the chat to the greeting and replayed the first query. With it cleared, the
      // back-nav remount restores the saved conversation instead.
      navigate(location.pathname, { replace: true, state: null })
    }, 0)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // As-you-type name suggestions are intentionally disabled: the dropdown competed
  // with simply typing a place question, and felt intrusive on mobile. The concierge
  // now answers direct place questions ("how is <place>", "what to order at <place>")
  // with typo tolerance, so there's no need for a typeahead panel.
  useEffect(() => {
    if (suggestions.length) setSuggestions([])
  }, [input, streaming, suggestions.length])

  function pickSuggestion(s) {
    track('search_suggestion_tap', { restaurantId: s.slug })
    setInput('')
    setSuggestions([])
    navigate('/r/' + s.slug)
  }

  // "not this" on a pick card — fire a negative signal + a refinement turn
  // so the concierge re-picks something else. Anonymous-safe (no login).
  // Widen tap (spec §5.2): fetch the trip tier for the same ask and append it
  // as its own honestly-labeled rail. Far places never render without this tap.
  async function handleWiden(card) {
    track('refine_used', { kind: 'widen', area: card?.tierInfo?.area })
    try {
      const wcoords = sessionGeoRef.current
        || (geo.lat && geo.lng ? { lat: geo.lat, lng: geo.lng } : null)
      const data = await post('/recommend', {
        rawQuery: lastUserTextRef.current || 'more options',
        context: {
          area: card?.tierInfo?.area || undefined,
          ...(!card?.tierInfo?.area && wcoords ? { lat: wcoords.lat, lng: wcoords.lng } : {}),
        },
        sessionId: finderStorage.getSessionId(),
        widen: 1,
      })
      if (data?.pick) {
        setMsgs(m => [...m, { role: 'assistant', card: data },
                      { role: 'assistant', content: 'further out, but worth it — scroll down' }])
        // the new rail lands below the fold — take the diner to it
        requestAnimationFrame(() => scrollToBottom?.())
        return 1 + (data.backups?.length || 0)
      }
      return 0                       // the CTA card shows the empty state
    } catch (e) {
      throw e                        // the CTA card shows tap-to-retry
    }
  }

  // Show-more (live-test ask 2026-06-11): fetch the next page for the SAME ask
  // (excludeSlugs = what's already on the rail) and extend that message's rail
  // in place. No new bubble — the rail just gets longer.
  async function handleMore(msgIndex, card) {
    track('refine_used', { kind: 'show_more', area: card?.tierInfo?.area })
    const onRail = [card.pick, ...(card.backups || [])].filter(Boolean).map(p => p.slug)
    // Same geo frame as the original search: named area when the rail is
    // area-framed, the session coords when it was a near-me ask. Page N of a
    // Mira Road rail must stay in Mira Road until the pool is dry.
    const coords = sessionGeoRef.current
      || (geo.lat && geo.lng ? { lat: geo.lat, lng: geo.lng } : null)
    try {
      const data = await post('/recommend', {
        rawQuery: lastUserTextRef.current || 'more options',
        context: {
          area: card?.tierInfo?.area || undefined,
          ...(!card?.tierInfo?.area && coords ? { lat: coords.lat, lng: coords.lng } : {}),
        },
        sessionId: finderStorage.getSessionId(),
        excludeSlugs: onRail.slice(0, 30),
      })
      const fresh = [data?.pick, ...(data?.backups || [])]
        .filter(Boolean)
        .filter(p => p.slug && !onRail.includes(p.slug))
      if (fresh.length) {
        setMsgs(m => m.map((msg, i) => i === msgIndex
          ? { ...msg, card: { ...msg.card, backups: [...(msg.card.backups || []), ...fresh] } }
          : msg))
      }
      return fresh.length          // the CTA card renders loading/empty/error itself
    } finally {
      // no chat bubbles for empty/error — the CTA card owns that feedback
    }
  }

  function handleReject(pick) {
    if (!pick) return
    track('concierge_reject', { slug: pick.slug })
    sendMessage('show me other options, not ' + pick.name)
  }

  // Mic toggle. First tap starts dictation (filling the input as the user
  // speaks); a second tap (or onend) stops. We deliberately do NOT auto-send —
  // the transcript stays in the input for the user to edit and submit. Cleaned
  // up on unmount via the effect below so a live session can't outlive the view.
  function toggleVoice() {
    if (listening) {
      stopDictationRef.current?.()
      return
    }
    const stop = startDictation({
      onResult: (transcript) => setInput(transcript),
      onEnd: () => { setListening(false); stopDictationRef.current = null },
      onError: () => { setListening(false); stopDictationRef.current = null },
    })
    if (!stop) return            // unsupported / failed to start — stay idle
    stopDictationRef.current = stop
    setListening(true)
    track('concierge_voice_used', {})
  }

  // Stop any live dictation if the component unmounts mid-listen.
  useEffect(() => () => { stopDictationRef.current?.() }, [])

  async function sendMessage(text) {
    const t = (text || '').trim()
    if (!t || streaming) return
    lastUserTextRef.current = t        // remembered so an errored turn can retry it
    setChips([])                       // a new turn supersedes the old chips
    setRecoveryChips([])               // …and any stale no-match recovery chips
    setStatusCue(STATUS_CUES[Math.floor(Math.random() * STATUS_CUES.length)])
    track('concierge_message', { query: t })

    // Just-in-time location: capture GPS before sending. Almost every food search
    // benefits from the diner's location (proximity, distance, "near me" continuity),
    // and the top searches ('cozy date spot', 'surprise me', 'lively for friends')
    // never say the words "near me" — so we ask on the FIRST search of the session
    // (and always for an explicit "near me"), NOT on page load. The act of searching
    // IS the DPDP location consent. We ask at most once per session so it never nags.
    const explicitNearMe = isNearMeIntent(t)
    // The diner named a specific area ('in bandra', 'around andheri') — they told us
    // where, so skip the just-in-time GPS ask (named-area searches don't go "unknown").
    // The negative lookahead drops common non-place words ('in the mood', 'at night').
    const namesArea = /\b(in|around)\s+(?!the\b|a\b|my\b|this\b|that\b|mood\b|night\b|morning\b|evening\b|afternoon\b|search\b)[a-z]{3,}/i.test(t)
    // Ask once per session, on the FIRST search that needs location (or any explicit
    // "near me") — NOT on page load. Most food searches don't say "near me".
    const wantLoc = (explicitNearMe || (!locAskedRef.current && !namesArea)) && !sessionGeoRef.current
    const locTrigger = explicitNearMe ? 'near_me' : 'first_search'
    if (wantLoc) {
      locAskedRef.current = true
      const permState = await queryLocationPermissionState()
      if (permState === 'denied') {
        // Permission blocked — requestLocation() can't prompt. Continue and find the
        // nearest we can. Show a brief, friendly note ONCE — no technical unblock
        // steps (we don't disclose the how/why), just that location's off.
        track('concierge_near_me_denied', { trigger: locTrigger })
        if (!locNotedRef.current) {
          locNotedRef.current = true
          setMsgs(m => [
            ...m,
            { role: 'assistant', content: '📍 Your location\'s off — showing the nearest I can find.' },
          ])
        }
      } else {
        // 'prompt' | 'granted' | 'unknown' — fire the browser prompt (or use the
        // already-granted coords). The search itself is the DPDP location consent.
        const c = getConsent()
        if (c && !c.location) setConsent({ ...c, location: true })
        const loc = await requestLocation()                          // triggers the prompt
        if (loc) {
          sessionGeoRef.current = loc
          setWhereLabel('Near you')
          track('concierge_near_me_located', { trigger: locTrigger })
        } else {
          track('concierge_near_me_denied', { trigger: locTrigger })
        }
      }
    }

    // History = every non-card turn (cards aren't replayed to the LLM). Keep
    // empty-string assistant turns so an errored turn still appears in context.
    // Cap at the last 12 turns — the backend ConciergeRequest enforces max_length=12
    // (and only uses the last 6), so an uncapped history 422s on long conversations.
    const history = msgs.filter(m => !m.card).map(m => ({ role: m.role, content: m.content || '' })).slice(-12)
    setMsgs(m => [...m, { role: 'user', content: t }, { role: 'assistant', content: '' }])
    // Coord priority: this session's "near me" capture → useGeoCity mount fix.
    let coords = sessionGeoRef.current
      || (geo.lat && geo.lng ? { lat: geo.lat, lng: geo.lng } : null)
    // Location-first: if we have no coords yet but location IS available (app
    // consent OR the browser permission is already granted), capture them now —
    // cached up to 5min so it's fast — so EVERY search (incl. the first
    // auto-sent one from a home vibe tile) respects the diner's location instead
    // of returning a place 40km away. No new prompt: only auto-capture when
    // permission is already granted.
    if (!coords && (hasConsent('location') || await locationPermissionGranted())) {
      const loc = await requestLocation({ timeout: 4000 })
      if (loc) { coords = loc; sessionGeoRef.current = loc; setWhereLabel('Near you') }
    }
    // Inject the remembered Plate dietary profile so the concierge respects the
    // diner's standing dietary/allergen constraints without re-typing them.
    const plate = finderStorage.getPlate()
    const savedArea = finderStorage.getArea()
    const ctx = {
      ...(coords ? { lat: coords.lat, lng: coords.lng } : {}),
      // No live GPS → pass the diner's saved area so they still get nearby results
      // (the backend uses it only as a fallback; a named area in the message wins).
      ...(!coords && savedArea ? { area: savedArea } : {}),
      ...(lastPickRef.current?.slug ? { lastPick: lastPickRef.current } : {}),
      ...(shownPicksRef.current?.length ? { shownPicks: shownPicksRef.current } : {}),
      ...(plate?.dietary?.length ? { dietary: plate.dietary } : {}),
      ...(plate?.avoidAllergens?.length ? { avoidAllergens: plate.avoidAllergens } : {}),
    }
    // Replace the last message immutably — never mutate the committed state object.
    const patchLast = (patch) => setMsgs(m => {
      const c = [...m]
      const last = c[c.length - 1]
      c[c.length - 1] = { ...last, ...patch(last) }
      return c
    })
    await send({ message: t, history, context: ctx }, {
      token: ({ text }) => patchLast((last) => ({ content: (last.content || '') + text })),
      // Insert the card BEFORE the trailing assistant text bubble so the bubble
      // stays last and keeps receiving token text (the reply references the card).
      card: (rec) => {
        setAwaitingResult(false)          // the real hero replaces the skeleton
        lastPickRef.current = rec?.pick ? { slug: rec.pick.slug, name: rec.pick.name } : lastPickRef.current
        // Remember the area we searched (so a GPS-blocked return visit reuses it) and
        // reflect it in the visible pill when we're not on live GPS.
        const cardArea = rec?.tierInfo?.area || rec?.pick?.area
        if (cardArea && !/^(near( me)?|me|nearby)$/i.test(String(cardArea).trim())) {
          finderStorage.setArea(cardArea)
          if (!sessionGeoRef.current) setWhereLabel(cardArea)
        }
        if (rec?.pick?.slug) {
          shownPicksRef.current = [
            { slug: rec.pick.slug, name: rec.pick.name },
            ...((rec.backups || []).filter(b => b?.slug).map(b => ({ slug: b.slug, name: b.name }))),
          ]
        }
        // First-rail guideway tip (spec §6.5) — fires exactly once ever.
        const railTip = rec?.pick ? nextTip('first_rail') : null
        // Append the card AFTER the streamed voice bubble so the order is
        // text → hero → alternatives. Safe: the SSE sends every token before the
        // `card` event, so no more content patches land on the trailing bubble.
        setMsgs(m => {
          const c = [...m]
          c.push({ role: 'assistant', card: rec })
          if (railTip) c.push({ role: 'assistant', content: railTip })
          return c
        })
      },
      // The brain emits 'searching' only when it's about to return places (not on a
      // clarify/place-answer turn) → reserve the hero slot with a skeleton.
      status: (d) => { if (d?.state === 'searching') setAwaitingResult(true) },
      chips: ({ chips }) => setChips(Array.isArray(chips) ? chips : []),
      // The search came back empty — offer recovery chips so the diner can
      // loosen one constraint in a tap instead of hitting a dead end.
      no_match: () => setRecoveryChips(RECOVERY_CHIPS),
      // Specific, never-bare error copy + an `error` flag so the bubble renders
      // the warning tint and the "↻ retry" affordance.
      error: ({ message }) => {
        track('concierge_error', { query: t })
        patchLast(() => ({ content: friendlyError(message), error: true }))
      },
    })
  }

  // Re-send the last user message after an error. Drops the errored assistant
  // turn (it's the trailing bubble) so the retry starts a clean reply, then fires
  // the same text again. A user-initiated stop is NOT routed here.
  function retryLast() {
    const t = lastUserTextRef.current
    if (!t || streaming) return
    track('concierge_retry', { query: t })
    // Remove the trailing errored assistant turn; sendMessage re-appends the
    // user+assistant pair, so the user bubble isn't duplicated.
    setMsgs(m => {
      const c = [...m]
      // Pop the errored assistant turn and its preceding user turn (we re-add them).
      if (c.length && c[c.length - 1].error) c.pop()
      if (c.length && c[c.length - 1].role === 'user') c.pop()
      return c
    })
    sendMessage(t)
  }

  // Diner pinned a precise spot on the map — treat it like GPS: use it now, remember it
  // for next time, reflect it in the pill, and continue the pending search from there.
  function onMapConfirm(loc) {
    sessionGeoRef.current = loc
    finderStorage.setPinnedGeo(loc)
    setWhereLabel('Pinned location')
    setMapOpen(false)
    track('concierge_map_pin_set', {})
    const t = lastUserTextRef.current
    if (t && !streaming) sendMessage(t)   // re-run the last ask from the pinned location
  }

  function submit(e) {
    e?.preventDefault()
    const text = input
    // Enter/submit ALWAYS sends the message to the concierge. Opening a suggested
    // place happens ONLY via a direct tap on a suggestion row (pickSuggestion) —
    // submitting must never silently navigate away to a deep-dive.
    setInput('')
    setSuggestions([])              // sending supersedes any open name matches
    sendMessage(text)
  }

  // Fresh empty-state detection: only the seed greeting is present (no user turn
  // yet) AND no hero handoff is pending (the auto-send effect runs after first
  // paint, so we re-derive the initial-query check here to avoid a starters flash
  // before that effect appends the user bubble). Once any user turn exists, hide.
  const hasUserTurn = msgs.some(m => m.role === 'user')
  const hasInitialQuery = Boolean(
    (typeof location.state?.initialQuery === 'string' && location.state.initialQuery.trim()) ||
    (typeof searchParams.get('q') === 'string' && (searchParams.get('q') || '').trim()),
  )
  const showStarters = !hasUserTurn && !hasInitialQuery && !initialSentRef.current

  // GUARANTEED chips — the diner must never be stranded on a bare clarifying
  // question with no tappable next step. The LLM's own chips (from
  // propose_replies) take precedence; when the cheap model forgets them and the
  // last assistant turn is a question, fill in sensible defaults keyed off what
  // the question is asking (area / kind-of-food / generic). Chips are
  // {label, value}; tapping sends the clean `value` (emoji stripped) via the
  // same sendMessage path, so "near me" chip sends "near me" → geolocation capture.
  const lastMsg = msgs[msgs.length - 1]
  const lastAssistantText = (lastMsg && lastMsg.role === 'assistant' && !lastMsg.card) ? (lastMsg.content || '') : ''
  const lastAssistantIsQuestion = isClarifyingQuestion(lastAssistantText, { streaming })
  // Single chip source: when the CURRENT turn produced a card and the turn is
  // idle, RefineDeck is the refinement affordance — suppress fallback and
  // recovery chips so they don't double up. LLM-emitted chips are always kept
  // (they're intentional). "The current turn produced a card" is detected by the
  // card being the second-to-last message (cards are spliced just before the
  // trailing assistant text bubble). The card now lands AFTER the voice (text →
  // hero → alternatives), optionally with a railTip after it, so scan the last
  // two messages. A no_match follow-up has no card → recovery chips still show.
  const lastTurnHasCard = !streaming && msgs.slice(-2).some((mm) => mm?.card)
  // Precedence: the LLM's own chips → (no-match recovery chips | fallback) unless
  // the last turn already delivered a card (RefineDeck covers that affordance).
  // 'kaise use karein?' (spec §6.5): the guideway's recall affordance — taps
  // append the example asks locally, no LLM round-trip. Detected here, before
  // the chip text would otherwise be sent as a turn.
  const HELP_CHIP = 'kaise use karein?'
  function handleChipTap(text) {
    if (text === HELP_CHIP) {
      setMsgs(m => [...m, { role: 'assistant', content:
        "easy — bas type karo jaise: 'sasta pizza aas-paas', 'date night in Bandra under ₹1500', 'group ke saath decide karna hai'. Cards aane ke baad swipe karo, ya poochho \'why this?\' / \'2nd wala kaisa hai?\'." }])
      return
    }
    sendMessage(text)
  }

  // Single action surface (live-test feedback 2026-06-11): after a card turn
  // the bottom chip row is EMPTY — even LLM-proposed chips — because the
  // RefineDeck under the rail already owns "tweak it" (three stacked chip rows
  // confused real users). Chat chips exist only on non-card turns.
  const shownChips = lastTurnHasCard
    ? []
    : chips.length
      ? chips
      : (recoveryChips.length
          ? recoveryChips
          : (lastAssistantIsQuestion ? fallbackChips(lastAssistantText) : []))

  // RefineDeck (different · cheaper · cozier · livelier) sits under the
  // latest result once a pick has been shown and the turn is idle. baseQuery is
  // the diner's most recent typed ask, which the deck appends a modifier to.
  const hasPick = msgs.some((m) => m.card)
  const lastUserText = (() => {
    for (let i = msgs.length - 1; i >= 0; i--) {
      if (msgs[i].role === 'user' && !msgs[i].card) return msgs[i].content || ''
    }
    return ''
  })()

  return (
    // h-full + minHeight:0 — fill the App shell's <main> exactly (the RESTROBOMB
    // app header is already laid out above by App.jsx's flex column), so the
    // chat header + message list + ChipRow + composer all fit within the
    // viewport and the composer stays pinned at the bottom. `.stage`'s
    // min-height:100dvh is overridden by the inline minHeight:0 so it can't
    // re-introduce the overflow that pushed the composer below the fold.
    <section className="stage relative flex flex-col h-full min-h-0" style={{ minHeight: 0 }}>
      <header className="px-5 pt-4 pb-2 flex items-center justify-between gap-2 max-w-xl mx-auto w-full">
        {/* ← back to home */}
        <Link to="/" aria-label="Back to home"
          className="btn-pill bg-canvas-700 text-cream hover:bg-canvas-600 px-3 py-1.5 text-base leading-none">
          ←
        </Link>
        <span className="sticker bg-acid text-canvas" style={{ '--sticker-tilt': '-2deg' }}><Sparkles size={11} aria-hidden className="inline" /> concierge</span>
        {/* new chat — clears the persisted conversation + resets to greeting */}
        <button type="button" onClick={newChat} aria-label="New chat"
          className="btn-pill bg-canvas-700 text-cream hover:bg-canvas-600 px-3 py-1.5 text-base leading-none flex items-center justify-center">
          <Trash2 size={15} aria-hidden />
        </button>
      </header>
      <div ref={scrollRef} className="flex-1 min-h-0 overflow-y-auto [overflow-anchor:auto] px-5 py-3 flex flex-col max-w-xl mx-auto w-full">
        {/* mt-auto bottom-anchors the whole thread (WhatsApp-style): a short
            conversation sits at the bottom near the composer, while a long one
            grows upward and scrolls from the top normally. */}
        <div className="flex flex-col gap-2 mt-auto">
        {msgs.map((m, i) => {
          // In the fresh empty-state the StarterPrompts carries its own
          // time-aware greeting, so suppress the static seed greeting bubble
          // (avoids two stacked greetings before the conversation starts).
          if (showStarters && i === 0 && m.role === 'assistant') return null
          if (m.card) {
            const backups = (m.card.backups || []).filter(Boolean)
            return (
              <div key={i} className="msg-in shrink-0 flex flex-col gap-3">
                {m.card.pick ? (
                  <>
                    {/* HERO — the one recommendation, full-width and prominent */}
                    <div className="px-5">
                      <p className="font-mono text-micro uppercase tracking-[0.12em] text-acid mb-1.5">{tierHeading(m.card)}</p>
                      <PlaceCard pick={m.card.pick} onReject={handleReject} source="concierge" hero />
                    </div>
                    {/* OTHER OPTIONS — the alternatives + the 'more' card, as a labeled
                        horizontal scroll below the hero (text → hero → alternatives). */}
                    {(backups.length > 0 || m.card.widenAvailable) && (
                      <ResultRail
                        picks={backups}
                        tierLabel="OTHER OPTIONS →"
                        widenAvailable={!!m.card.widenAvailable}
                        onWiden={() => handleWiden(m.card)}
                        onMore={() => handleMore(i, m.card)}
                        onReject={handleReject}
                        source="concierge"
                      />
                    )}
                  </>
                ) : (
                  <ConciergeCard rec={m.card} onReject={handleReject} />
                )}
              </div>
            )
          }
          const isLast = i === msgs.length - 1
          // The streaming bubble is the last assistant turn while a turn is live.
          const isLive = isLast && m.role === 'assistant' && streaming
          // No tokens yet → friendly status cue (shimmering placeholder bubble).
          // text-cream (not -dim) so the cue stays legible UNDER the shimmer
          // highlight; the `|| STATUS_CUES[0]` guard means it's never a bare
          // empty pill even on the very first send.
          if (isLive && !m.content) {
            return (
              <div key={i} className="msg-in shrink-0 self-start max-w-[88%] px-3.5 py-2 rounded-2xl text-sm leading-snug bg-canvas-700 text-cream concierge-shimmer" aria-live="polite">
                {statusCue || STATUS_CUES[0]}
              </div>
            )
          }
          // Errored assistant turn — subtle warning tint + a one-tap retry that
          // resends the last user message. (A user-initiated stop is never an
          // error, so it never lands here.)
          if (m.error) {
            return (
              <div key={i} className="msg-in shrink-0 self-start max-w-[88%] flex flex-col gap-1.5 px-3.5 py-2 rounded-2xl text-sm leading-snug bg-flame/15 text-cream border border-flame/40">
                <span>{m.content}</span>
                <button type="button" onClick={retryLast} disabled={streaming}
                  aria-label="Retry"
                  className="btn-pill self-start bg-flame text-canvas text-caption px-3 py-1 disabled:opacity-50">
                  ↻ retry
                </button>
              </div>
            )
          }
          return (
            <div key={i} className={`msg-in shrink-0 max-w-[88%] px-3.5 py-2 rounded-2xl text-sm leading-snug ${m.role === 'user' ? 'self-end bg-magenta text-canvas' : 'self-start bg-canvas-700 text-cream'}`}>
              {m.role === 'user' ? m.content : renderRich(m.content)}
              {/* Blinking caret while tokens are still flowing into this bubble. */}
              {isLive && m.content ? <span className="concierge-caret" aria-hidden="true">▍</span> : null}
            </div>
          )
        })}
        {/* Skeleton hero — reserves the result slot while the brain is searching, so
            the answer fills in (it sits below the streaming voice bubble, matching the
            text → hero → alternatives order). Cleared the instant the card lands. */}
        {awaitingResult && <SkeletonHero />}
        {/* Fresh empty-state — time-aware greeting + tappable starter prompts.
            Hidden the moment a user turn exists or a hero query auto-sent. */}
        {showStarters && <StarterPrompts onPick={sendMessage} disabled={streaming} />}
        {/* Refine deck — one-tap "different / cheaper / cozier / livelier" under
            the latest pick. Only once a pick exists and the turn is idle. */}
        {hasPick && !streaming && lastUserText && (
          <div className="shrink-0">
            <RefineDeck
              baseQuery={lastUserText}
              onRefine={(q) => { track('refine_used', { kind: 'deck' }); sendMessage(q) }}
            />
          </div>
        )}
        <div ref={endRef} />
        </div>
      </div>
      {/* ↓latest pill — only while the user has scrolled UP. Floats over the
          message list, just above the chips/composer. Tapping snaps to bottom. */}
      {!isAtBottom && (
        <button
          type="button"
          onClick={() => scrollToBottom('smooth')}
          aria-label="Scroll to latest"
          className="concierge-jump absolute right-4 z-30 btn-pill bg-acid text-canvas px-3.5 py-1 text-xs font-semibold shadow-lg"
        >
          ↓ latest
        </button>
      )}
      {/* Visible session memory (spec §5.4) — what the chat already knows.
          Tapping a chip prefills a correction instead of re-interrogating. */}
      {/* Always-visible location — WHERE we're searching. 'Near you' on live GPS,
          else the area (last search → saved area). Tap to change: essential when GPS
          is off, or when the diner is somewhere other than their saved area. */}
      <div className="px-5 pt-1.5 shrink-0 flex gap-2 items-center" data-testid="location-pill-row">
        <button
          onClick={() => setInput(whereLabel ? 'change area to ' : 'in ')}
          className="chip chip-action shrink-0"
          aria-label={`${whereLabel || 'set your area'} — tap to change search location`}>
          📍 {whereLabel || 'Set your area'} ✎
        </button>
        <button
          onClick={() => setMapOpen(true)}
          className="chip chip-action shrink-0 text-cream-dim"
          aria-label="Set your location on a map">
          Set on map
        </button>
      </div>
      <ContextBar
        axes={(() => {
          const plate = finderStorage.getPlate()
          return { dietary: plate?.dietary?.length ? plate.dietary.join(' · ') : null }
        })()}
        onEdit={(axis) => setInput(`change ${axis} to `)}
      />
      {/* help recall only on idle non-card turns — after a card the
          RefineDeck is the single affordance (chip discipline, ff47abc9) */}
      <ChipRow chips={shownChips.length ? shownChips : (!lastTurnHasCard && msgs.length > 1 ? [HELP_CHIP] : [])} onTap={handleChipTap} disabled={streaming} />
      {suggestions.length > 0 && input.trim() && !streaming && (
        <SearchSuggestions suggestions={suggestions} onPick={pickSuggestion} />
      )}
      {/* The shared `concierge-input` view-transition-name matches the home
          hero search box (CinematicWelcome) so the box MORPHS into this
          composer when arriving from the landing page submit. */}
      <form onSubmit={submit} className="px-5 pt-3 flex gap-2 max-w-xl mx-auto w-full"
        style={{
          viewTransitionName: 'concierge-input',
          // Rise above the on-screen keyboard (visualViewport → --kb-inset)
          // without the layout jumping. Keeps the iOS home-indicator safe-area.
          paddingBottom: 'calc(0.75rem + env(safe-area-inset-bottom, 0px) + var(--kb-inset, 0px))',
        }}>
        <input value={input} onChange={e => setInput(e.target.value)}
          onBlur={() => setTimeout(() => setSuggestions([]), 150)}
          placeholder={listening ? 'listening…' : 'cozy date night in bandra…'} aria-label="Message the concierge"
          className="flex-1 rounded-full bg-canvas-700 text-cream px-4 py-3 outline-none placeholder:text-cream-dim" />
        {/* Voice dictation mic — mirrors the home SearchBar (cyan glow + pulse
            while listening, Mic/◉ glyphs). Hidden entirely when unsupported. */}
        {voiceSupported && (
          <button type="button" onClick={toggleVoice}
            aria-label={listening ? 'Stop listening' : 'Voice input'}
            className={[
              'btn-pill px-5 transition-all',
              listening
                ? 'bg-cyan text-canvas shadow-glow-cyan animate-pulse'
                : 'bg-canvas-700 text-cream hover:bg-canvas-600',
            ].join(' ')}>
            {listening ? '◉' : <Mic size={16} aria-hidden />}
          </button>
        )}
        {streaming
          ? <button type="button" onClick={stop} aria-label="Stop"
              className="btn-pill bg-canvas-600 text-cream px-5">⏹</button>
          : <button type="submit" disabled={!input.trim()} aria-label="Send"
              className="btn-pill bg-cream text-canvas disabled:bg-canvas-600 disabled:text-cream-dim px-5">→</button>}
      </form>
      <MapPinPicker
        open={mapOpen}
        initial={sessionGeoRef.current
          || (geo.lat && geo.lng ? { lat: geo.lat, lng: geo.lng } : null)}
        onConfirm={onMapConfirm}
        onClose={() => setMapOpen(false)}
      />
    </section>
  )
}

export default function ConciergeRoute() {
  // DPDP §6 — gate the entire concierge on ai consent. ConciergeChat (which
  // owns all hooks) is only mounted when consent is granted, so the hook-call
  // order is always stable inside each component.
  if (!aiConsentGranted()) return <AiConsentRequired />
  return <ConciergeChat />
}
