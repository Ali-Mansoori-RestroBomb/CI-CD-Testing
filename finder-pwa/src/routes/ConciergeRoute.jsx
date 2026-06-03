// /chat — AI Concierge. Streaming chat with inline cards + tappable chips.
import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useLocation, useSearchParams } from 'react-router-dom'
import { useConciergeStream } from '../hooks/useConciergeStream'
import { useStickToBottom } from '../hooks/useStickToBottom'
import { ConciergeCard } from '../components/finder/ConciergeCard'
import { SearchSuggestions } from '../components/finder/SearchSuggestions'
import { ChipRow } from '../components/finder/ChipRow'
import { useGeoCity } from '../hooks/useGeoCity'
import { useFinderAPI } from '../hooks/useFinderAPI'
import { track } from '../lib/track'
import { aiConsentGranted, getConsent, setConsent } from '../lib/consent'
import { isLikelyNameLookup } from '../lib/nameIntent'
import { isNearMeIntent, requestLocation } from '../lib/geolocate'

// Friendly, rotating "thinking" cues shown on the placeholder bubble while a
// turn is in-flight but no tokens have arrived yet — anything but a bare "…".
const STATUS_CUES = [
  '🔍 finding the perfect spot…',
  '👀 tasting the options…',
  '🍽 scanning the area…',
]

// Separate component so it can be unit-tested without the full route setup.
export function AiConsentRequired() {
  return (
    <section className="stage flex flex-col h-[100dvh]">
      <header className="px-5 pt-4 pb-2">
        <span className="sticker bg-acid text-canvas" style={{ '--sticker-tilt': '-2deg' }}>✨ concierge</span>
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
  const geo = useGeoCity()
  const navigate = useNavigate()
  const location = useLocation()
  const [searchParams] = useSearchParams()
  const { get } = useFinderAPI()
  const [input, setInput] = useState('')
  const [suggestions, setSuggestions] = useState([])
  const [chips, setChips] = useState([])
  // msgs: {role:'user'|'assistant', content?, card?}
  const [msgs, setMsgs] = useState([{ role: 'assistant', content: "Hey — what are you in the mood for? I'll find you a spot." }])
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
  // Coords captured by an explicit "near me" this session. Once set, every
  // follow-up turn stays proximity-aware (the GPS prompt only fires once).
  const sessionGeoRef = useRef(null)
  // Fire the landing-page hero query into the chat exactly once. A ref (not
  // state) so React strict-mode's double-mount can't double-send.
  const initialSentRef = useRef(false)
  // Status cue for the current in-flight turn — picked once per send so it
  // doesn't flicker between cues on every re-render while we wait for tokens.
  const [statusCue, setStatusCue] = useState(STATUS_CUES[0])

  useEffect(() => { track('concierge_opened', {}) }, [])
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
    initialSentRef.current = true
    sendMessage(initial)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Deep-Dive P2 — debounced as-you-type name matches under the input. Pure
  // index lookup (no LLM): type ≥2 chars → /finder/search → suggestions panel.
  // Stale-response guard: each request captures the query it was fired for and
  // only commits if that query is still the live input, so out-of-order
  // responses can never flash an old result set.
  useEffect(() => {
    const q = input.trim()
    if (q.length < 2 || streaming) { setSuggestions([]); return }
    let cancelled = false
    const t = setTimeout(async () => {
      try {
        const res = await get('/search?q=' + encodeURIComponent(q))
        if (!cancelled) setSuggestions(res?.results || [])
      } catch {
        if (!cancelled) setSuggestions([])
      }
    }, 180)
    return () => { cancelled = true; clearTimeout(t) }
  }, [input, streaming, get])

  function pickSuggestion(s) {
    track('search_suggestion_tap', { restaurantId: s.slug })
    setInput('')
    setSuggestions([])
    navigate('/r/' + s.slug)
  }

  async function sendMessage(text) {
    const t = (text || '').trim()
    if (!t || streaming) return
    setChips([])                       // a new turn supersedes the old chips
    setStatusCue(STATUS_CUES[Math.floor(Math.random() * STATUS_CUES.length)])
    track('concierge_message', { query: t })

    // "Near me" → actually capture GPS before sending. The explicit user action
    // (typing or tapping "near me") IS the location consent under DPDP, so we
    // persist location consent and fire the browser permission prompt on demand.
    // Coords are remembered for the session so follow-ups stay proximity-aware.
    if (isNearMeIntent(t) && !sessionGeoRef.current) {
      const c = getConsent()
      if (c && !c.location) setConsent({ ...c, location: true })   // the tap is the consent
      const loc = await requestLocation()                          // triggers the prompt
      if (loc) {
        sessionGeoRef.current = loc
        track('concierge_near_me_located', {})
      } else {
        // Denied / failed: send anyway. The concierge's LOCATION-REQUIRED rule
        // then asks for a specific area (its propose_replies area chips), so the
        // search never silently falls back to a global, Mira-biased result set.
        track('concierge_near_me_denied', {})
      }
    }

    // History = every non-card turn (cards aren't replayed to the LLM). Keep
    // empty-string assistant turns so an errored turn still appears in context.
    // Cap at the last 12 turns — the backend ConciergeRequest enforces max_length=12
    // (and only uses the last 6), so an uncapped history 422s on long conversations.
    const history = msgs.filter(m => !m.card).map(m => ({ role: m.role, content: m.content || '' })).slice(-12)
    setMsgs(m => [...m, { role: 'user', content: t }, { role: 'assistant', content: '' }])
    // Coord priority: this session's "near me" capture → useGeoCity mount fix.
    const coords = sessionGeoRef.current
      || (geo.lat && geo.lng ? { lat: geo.lat, lng: geo.lng } : null)
    const ctx = {
      ...(coords ? { lat: coords.lat, lng: coords.lng } : {}),
      ...(lastPickRef.current?.slug ? { lastPick: lastPickRef.current } : {}),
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
        lastPickRef.current = rec?.pick ? { slug: rec.pick.slug, name: rec.pick.name } : lastPickRef.current
        setMsgs(m => {
          const c = [...m]
          c.splice(Math.max(0, c.length - 1), 0, { role: 'assistant', card: rec })
          return c
        })
      },
      chips: ({ chips }) => setChips(Array.isArray(chips) ? chips : []),
      error: ({ message }) => patchLast(() => ({ content: message })),
    })
  }

  function submit(e) {
    e?.preventDefault()
    const text = input
    // Deep-Dive P2 — deterministic known-item intent. If the submitted text is
    // essentially a bare restaurant name with a strong top match, jump straight
    // to the deep-dive (no LLM). Discovery queries fall through to the concierge.
    const top = suggestions[0]
    if (isLikelyNameLookup(input, top)) {
      track('search_known_item', { restaurantId: top.slug })
      setInput('')
      setSuggestions([])
      navigate('/r/' + top.slug)
      return
    }
    setInput('')
    setSuggestions([])              // sending supersedes any open name matches
    sendMessage(text)
  }

  return (
    <section className="stage relative flex flex-col h-[100dvh]">
      <header className="px-5 pt-4 pb-2">
        <span className="sticker bg-acid text-canvas" style={{ '--sticker-tilt': '-2deg' }}>✨ concierge</span>
      </header>
      <div ref={scrollRef} className="flex-1 overflow-y-auto [overflow-anchor:auto] px-5 py-3 flex flex-col gap-2 max-w-xl mx-auto w-full">
        {msgs.map((m, i) => {
          if (m.card) return <div key={i} className="msg-in shrink-0"><ConciergeCard rec={m.card} /></div>
          const isLast = i === msgs.length - 1
          // The streaming bubble is the last assistant turn while a turn is live.
          const isLive = isLast && m.role === 'assistant' && streaming
          // No tokens yet → friendly status cue (shimmering placeholder bubble).
          if (isLive && !m.content) {
            return (
              <div key={i} className="msg-in shrink-0 self-start max-w-[88%] px-3.5 py-2 rounded-2xl text-sm leading-snug bg-canvas-700 text-cream-dim concierge-shimmer" aria-live="polite">
                {statusCue}
              </div>
            )
          }
          return (
            <div key={i} className={`msg-in shrink-0 max-w-[88%] px-3.5 py-2 rounded-2xl text-sm leading-snug ${m.role === 'user' ? 'self-end bg-magenta text-canvas' : 'self-start bg-canvas-700 text-cream'}`}>
              {m.content}
              {/* Blinking caret while tokens are still flowing into this bubble. */}
              {isLive && m.content ? <span className="concierge-caret" aria-hidden="true">▍</span> : null}
            </div>
          )
        })}
        <div ref={endRef} />
      </div>
      {/* ↓latest pill — only while the user has scrolled UP. Floats over the
          message list, just above the chips/composer. Tapping snaps to bottom. */}
      {!isAtBottom && (
        <button
          type="button"
          onClick={() => scrollToBottom('smooth')}
          aria-label="Scroll to latest"
          className="concierge-jump absolute left-1/2 -translate-x-1/2 z-10 btn-pill bg-acid text-canvas px-4 py-1.5 text-xs font-semibold shadow-lg"
        >
          ↓ latest
        </button>
      )}
      <ChipRow chips={chips} onTap={sendMessage} disabled={streaming} />
      {suggestions.length > 0 && input.trim() && !streaming && (
        <SearchSuggestions suggestions={suggestions} onPick={pickSuggestion} />
      )}
      {/* The shared `concierge-input` view-transition-name matches the home
          hero search box (CinematicWelcome) so the box MORPHS into this
          composer when arriving from the landing page submit. */}
      <form onSubmit={submit} className="px-5 py-3 flex gap-2 max-w-xl mx-auto w-full" style={{ viewTransitionName: 'concierge-input' }}>
        <input value={input} onChange={e => setInput(e.target.value)}
          onBlur={() => setTimeout(() => setSuggestions([]), 150)}
          placeholder="cozy date night in bandra…" aria-label="Message the concierge"
          className="flex-1 rounded-full bg-canvas-700 text-cream px-4 py-3 outline-none placeholder:text-cream-dim" />
        {streaming
          ? <button type="button" onClick={stop} aria-label="Stop"
              className="btn-pill bg-canvas-600 text-cream px-5">⏹</button>
          : <button type="submit" disabled={!input.trim()} aria-label="Send"
              className="btn-pill bg-cream text-canvas disabled:bg-canvas-600 disabled:text-cream-dim px-5">→</button>}
      </form>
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
