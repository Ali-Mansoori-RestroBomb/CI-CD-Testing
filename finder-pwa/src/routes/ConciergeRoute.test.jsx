import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor, fireEvent, act } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

// ── Mocks ──────────────────────────────────────────────────────────────
const getMock = vi.fn()
const postMock = vi.fn()
vi.mock('../hooks/useFinderAPI', () => ({
  useFinderAPI: () => ({ get: getMock, post: postMock }),
}))
const navigateMock = vi.fn()
vi.mock('react-router-dom', async (orig) => ({
  ...(await orig()),
  useNavigate: () => navigateMock,
}))
const sendMock = vi.fn()
const stopMock = vi.fn()
// Mutable so individual tests can drive the streaming/status the UI renders.
let streamState = { streaming: false, status: 'idle' }
vi.mock('../hooks/useConciergeStream', () => ({
  useConciergeStream: () => ({
    send: sendMock,
    stop: stopMock,
    abort: stopMock,
    streaming: streamState.streaming,
    status: streamState.status,
  }),
}))
vi.mock('../hooks/useGeoCity', () => ({ useGeoCity: () => ({}) }))
const trackMock = vi.fn()
vi.mock('../lib/track', () => ({ track: (...a) => trackMock(...a), trackImpressions: vi.fn() }))
// AI consent granted so ConciergeChat (which owns the suggestion hooks) mounts.
// getConsent/setConsent are stubbed so the near-me consent write is observable.
const setConsentMock = vi.fn()
vi.mock('../lib/consent', () => ({
  aiConsentGranted: () => true,
  // analytics+ai granted so the local conversation-persistence effect is active.
  getConsent: () => ({ version: 2, ai: true, location: false, analytics: true }),
  setConsent: (...a) => setConsentMock(...a),
  hasConsent: (k) => ({ ai: true, location: false, analytics: true })[k] || false,
}))
// requestLocation is the on-demand GPS prompt; the real near-me regex is reused.
// queryLocationPermissionState defaults to 'prompt' so all existing tests keep
// their pre-fix behaviour (requestLocation is called normally).
const requestLocationMock = vi.fn()
const queryLocationPermissionStateMock = vi.fn().mockResolvedValue('prompt')
vi.mock('../lib/geolocate', async (orig) => ({
  ...(await orig()),
  requestLocation: (...a) => requestLocationMock(...a),
  queryLocationPermissionState: (...a) => queryLocationPermissionStateMock(...a),
}))
// Voice dictation — mutable support flag so individual tests drive the mic's
// presence; startDictation returns a stop fn and exposes the wired handlers.
let voiceSupported = false
const startDictationMock = vi.fn()
const voiceStopMock = vi.fn()
vi.mock('../lib/voice', () => ({
  isVoiceSupported: () => voiceSupported,
  startDictation: (...a) => { startDictationMock(...a); return voiceStopMock },
}))
// Conversation persistence — `loadConversation` is mutable so a test can stage a
// saved conversation that should restore on mount; save/clear are spies.
let loadedConversation = null
const saveConversationMock = vi.fn()
const clearConversationMock = vi.fn()
vi.mock('../lib/conciergeStorage', () => ({
  loadConversation: () => loadedConversation,
  saveConversation: (...a) => saveConversationMock(...a),
  clearConversation: (...a) => clearConversationMock(...a),
}))

// jsdom does not implement scrollIntoView / scrollTo (the chat smart-scrolls on
// new msgs via the scroll container's scrollTo).
Element.prototype.scrollIntoView = vi.fn()
Element.prototype.scrollTo = vi.fn()

import ConciergeRoute, { renderRich } from './ConciergeRoute.jsx'
// Real storage (not mocked) — the route reads finderStorage.getPlate() to inject
// the diner's standing dietary profile into the concierge request context.
import { finderStorage } from '../storage/finderStorage'

function renderRoute(initialEntries = ['/chat']) {
  return render(
    <MemoryRouter initialEntries={initialEntries}>
      <ConciergeRoute />
    </MemoryRouter>,
  )
}

beforeEach(() => {
  getMock.mockReset()
  postMock.mockReset()
  navigateMock.mockReset()
  trackMock.mockReset()
  sendMock.mockReset()
  stopMock.mockReset()
  setConsentMock.mockReset()
  requestLocationMock.mockReset()
  queryLocationPermissionStateMock.mockReset().mockResolvedValue('prompt')
  startDictationMock.mockReset()
  voiceStopMock.mockReset()
  saveConversationMock.mockReset()
  clearConversationMock.mockReset()
  loadedConversation = null
  voiceSupported = false
  streamState = { streaming: false, status: 'idle' }
  finderStorage.clear()   // no stale Plate leaks between tests
})

describe('ConciergeRoute — no as-you-type typeahead', () => {
  it('does not fire a /search typeahead while typing (dropdown removed)', async () => {
    getMock.mockResolvedValue({
      results: [{ slug: 'bastian-bandra', name: 'Bastian', area: 'Bandra West', rating: 4.5 }],
    })
    renderRoute()
    const input = screen.getByLabelText('Message the concierge')
    fireEvent.change(input, { target: { value: 'bastian' } })
    // Give the old debounce window a chance to (not) fire.
    await new Promise((r) => setTimeout(r, 300))
    expect(getMock).not.toHaveBeenCalledWith(expect.stringContaining('/search'))
    expect(screen.queryByText('Bastian')).not.toBeInTheDocument()
  })
})

describe('ConciergeRoute — submit always sends to the concierge', () => {
  it('submitting a place name SENDS to the concierge and never silently navigates', async () => {
    // A place name is just a message — the concierge answers it (with typo
    // tolerance); submit must never auto-navigate to a deep-dive.
    sendMock.mockResolvedValue(undefined)
    renderRoute()
    const input = screen.getByLabelText('Message the concierge')
    fireEvent.change(input, { target: { value: 'bastian' } })
    fireEvent.click(screen.getByLabelText('Send'))
    await waitFor(() => expect(sendMock).toHaveBeenCalled())
    expect(sendMock.mock.calls[0][0]).toMatchObject({ message: 'bastian' })
    expect(navigateMock).not.toHaveBeenCalled()
  })

  it('submitting a discovery query sends to the concierge and does not navigate', async () => {
    sendMock.mockResolvedValue(undefined)
    renderRoute()
    const input = screen.getByLabelText('Message the concierge')
    fireEvent.change(input, { target: { value: 'best biryani in bandra' } })
    fireEvent.click(screen.getByLabelText('Send'))
    await waitFor(() => expect(sendMock).toHaveBeenCalled())
    expect(navigateMock).not.toHaveBeenCalled()
  })
})

describe('ConciergeRoute — Plate dietary injected into the request context', () => {
  it('spreads a remembered Plate (dietary + allergens) into the send context', async () => {
    getMock.mockResolvedValue({ results: [] })
    sendMock.mockResolvedValue(undefined)
    finderStorage.setPlate({ dietary: ['pure_veg'], avoidAllergens: ['nuts'] })
    renderRoute()
    const input = screen.getByLabelText('Message the concierge')
    fireEvent.change(input, { target: { value: 'romantic dinner in bandra' } })
    fireEvent.click(screen.getByLabelText('Send'))

    await waitFor(() => expect(sendMock).toHaveBeenCalledTimes(1))
    expect(sendMock.mock.calls[0][0].context).toMatchObject({
      dietary: ['pure_veg'],
      avoidAllergens: ['nuts'],
    })
  })

  it('omits dietary/allergen keys when no Plate is set', async () => {
    getMock.mockResolvedValue({ results: [] })
    sendMock.mockResolvedValue(undefined)
    renderRoute()
    const input = screen.getByLabelText('Message the concierge')
    fireEvent.change(input, { target: { value: 'rooftop drinks' } })
    fireEvent.click(screen.getByLabelText('Send'))

    await waitFor(() => expect(sendMock).toHaveBeenCalledTimes(1))
    const ctx = sendMock.mock.calls[0][0].context
    expect(ctx.dietary).toBeUndefined()
    expect(ctx.avoidAllergens).toBeUndefined()
  })
})

describe('ConciergeRoute — initial query auto-send (landing hero handoff)', () => {
  it('auto-sends location.state.initialQuery exactly once on mount', async () => {
    getMock.mockResolvedValue({ results: [] })
    sendMock.mockResolvedValue(undefined)
    render(
      <MemoryRouter initialEntries={[{ pathname: '/chat', state: { initialQuery: 'cozy date night in bandra' } }]}>
        <ConciergeRoute />
      </MemoryRouter>,
    )
    await waitFor(() => expect(sendMock).toHaveBeenCalledTimes(1))
    expect(sendMock.mock.calls[0][0]).toMatchObject({ message: 'cozy date night in bandra' })
    // The query renders as the first user bubble.
    expect(screen.getByText('cozy date night in bandra')).toBeInTheDocument()
  })

  it('falls back to the ?q= param when no router state is present', async () => {
    getMock.mockResolvedValue({ results: [] })
    sendMock.mockResolvedValue(undefined)
    renderRoute(['/chat?q=rooftop%20with%20a%20view'])
    await waitFor(() => expect(sendMock).toHaveBeenCalledTimes(1))
    expect(sendMock.mock.calls[0][0]).toMatchObject({ message: 'rooftop with a view' })
  })

  it('does not auto-send when there is no initial query', async () => {
    getMock.mockResolvedValue({ results: [] })
    sendMock.mockResolvedValue(undefined)
    renderRoute(['/chat'])
    await new Promise((r) => setTimeout(r, 50))
    expect(sendMock).not.toHaveBeenCalled()
  })

  // Regression: the auto-send is DEFERRED via setTimeout(…, 0) and cleared on
  // cleanup so React StrictMode's mount→unmount→mount double-mount can't fire
  // the send on the throwaway mount (where the streaming hook would then abort it
  // and the once-guard would block the re-send → empty bubble → user must retype).
  it('does not send when the route unmounts before the deferred timer fires', async () => {
    vi.useFakeTimers()
    try {
      getMock.mockResolvedValue({ results: [] })
      sendMock.mockResolvedValue(undefined)
      const { unmount } = render(
        <MemoryRouter initialEntries={[{ pathname: '/chat', state: { initialQuery: 'cozy date night in bandra' } }]}>
          <ConciergeRoute />
        </MemoryRouter>,
      )
      // The send is scheduled but NOT yet fired (deferred to a 0ms timer).
      expect(sendMock).not.toHaveBeenCalled()
      // Unmount before the timer fires — the cleanup must clear it.
      unmount()
      act(() => { vi.runAllTimers() })
      // The throwaway-mount timer was cleared → no send leaked through.
      expect(sendMock).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  // Simulates the StrictMode double-mount: render → unmount (throwaway mount's
  // timer cleared) → render again (stable mount). The send must fire EXACTLY ONCE
  // on the stable mount, never on the throwaway one.
  it('fires exactly once on the stable mount across a StrictMode-like double-mount', async () => {
    getMock.mockResolvedValue({ results: [] })
    sendMock.mockResolvedValue(undefined)
    const entries = [{ pathname: '/chat', state: { initialQuery: 'rooftop with a view' } }]
    // Throwaway mount#1 — scheduled, then immediately torn down before it fires.
    const { unmount } = render(
      <MemoryRouter initialEntries={entries}>
        <ConciergeRoute />
      </MemoryRouter>,
    )
    unmount()
    // Stable mount#2 — a fresh component instance (fresh refs), its deferred timer
    // survives and fires once.
    render(
      <MemoryRouter initialEntries={entries}>
        <ConciergeRoute />
      </MemoryRouter>,
    )
    await waitFor(() => expect(sendMock).toHaveBeenCalledTimes(1))
    expect(sendMock.mock.calls[0][0]).toMatchObject({ message: 'rooftop with a view' })
  })
})

describe('ConciergeRoute — "near me" captures GPS and searches proximity', () => {
  function typeAndSend(value) {
    const input = screen.getByLabelText('Message the concierge')
    fireEvent.change(input, { target: { value } })
    fireEvent.click(screen.getByLabelText('Send'))
  }

  it('a "near me" message requests location and passes lat/lng into the send context', async () => {
    getMock.mockResolvedValue({ results: [] })
    sendMock.mockResolvedValue(undefined)
    requestLocationMock.mockResolvedValue({ lat: 19.07, lng: 72.87 })
    renderRoute()

    typeAndSend('best biryani near me')

    await waitFor(() => expect(sendMock).toHaveBeenCalledTimes(1))
    expect(requestLocationMock).toHaveBeenCalled()
    // The explicit tap is the location consent (DPDP).
    expect(setConsentMock).toHaveBeenCalledWith(expect.objectContaining({ location: true }))
    expect(sendMock.mock.calls[0][0].context).toMatchObject({ lat: 19.07, lng: 72.87 })
  })

  it('still sends (without coords) when location is denied/unavailable', async () => {
    getMock.mockResolvedValue({ results: [] })
    sendMock.mockResolvedValue(undefined)
    requestLocationMock.mockResolvedValue(null)
    renderRoute()

    typeAndSend('cheap eats nearby')

    await waitFor(() => expect(sendMock).toHaveBeenCalledTimes(1))
    expect(requestLocationMock).toHaveBeenCalled()
    const ctx = sendMock.mock.calls[0][0].context
    expect(ctx.lat).toBeUndefined()
    expect(ctx.lng).toBeUndefined()
  })

  it('does not request location when the diner NAMED an area (in bandra)', async () => {
    getMock.mockResolvedValue({ results: [] })
    sendMock.mockResolvedValue(undefined)
    renderRoute()

    typeAndSend('romantic dinner in bandra')

    await waitFor(() => expect(sendMock).toHaveBeenCalledTimes(1))
    expect(requestLocationMock).not.toHaveBeenCalled()   // they told us where
  })

  it('asks for location on the FIRST vibe search that did not say "near me"', async () => {
    getMock.mockResolvedValue({ results: [] })
    sendMock.mockResolvedValue(undefined)
    requestLocationMock.mockResolvedValue({ lat: 19.07, lng: 72.87 })
    renderRoute()

    typeAndSend('cozy romantic date spot under 1500')   // no "near me", no named area

    await waitFor(() => expect(sendMock).toHaveBeenCalledTimes(1))
    expect(requestLocationMock).toHaveBeenCalled()       // just-in-time ask fires
    expect(sendMock.mock.calls[0][0].context).toMatchObject({ lat: 19.07, lng: 72.87 })
  })

  it('asks for location at most once per session', async () => {
    getMock.mockResolvedValue({ results: [] })
    sendMock.mockResolvedValue(undefined)
    requestLocationMock.mockResolvedValue(null)          // diner dismisses the prompt
    renderRoute()

    typeAndSend('surprise me')
    await waitFor(() => expect(sendMock).toHaveBeenCalledTimes(1))
    typeAndSend('something cheaper')
    await waitFor(() => expect(sendMock).toHaveBeenCalledTimes(2))
    expect(requestLocationMock).toHaveBeenCalledTimes(1) // not re-asked on the follow-up
  })

  it('always shows the location pill — "Set your area" when nothing is known', () => {
    getMock.mockResolvedValue({ results: [] })
    renderRoute()
    expect(screen.getByLabelText(/change search location/i)).toHaveTextContent(/set your area/i)
  })

  it('shows the SAVED area in the pill and sends it as the location when GPS is blocked', async () => {
    finderStorage.setArea('Andheri West')
    getMock.mockResolvedValue({ results: [] })
    sendMock.mockResolvedValue(undefined)
    requestLocationMock.mockResolvedValue(null)
    queryLocationPermissionStateMock.mockResolvedValue('denied')
    renderRoute()

    expect(screen.getByLabelText(/change search location/i)).toHaveTextContent(/Andheri West/)

    typeAndSend('cozy cafe')
    await waitFor(() => expect(sendMock).toHaveBeenCalledTimes(1))
    const ctx = sendMock.mock.calls[0][0].context
    expect(ctx).toMatchObject({ area: 'Andheri West' })   // saved area used as the location
    expect(ctx.lat).toBeUndefined()
  })
})

describe('ConciergeRoute — rich empty-state (time-aware greeting + starters)', () => {
  it('renders starter prompts on a fresh /chat (no initial query)', async () => {
    getMock.mockResolvedValue({ results: [] })
    renderRoute(['/chat'])

    // The four opinionated starters render as tappable chips (Hinglish+English,
    // spec §6.5 guideway).
    expect(await screen.findByText('sasta pizza aas-paas')).toBeInTheDocument()
    expect(screen.getByText('date night in bandra under ₹1500')).toBeInTheDocument()
    expect(screen.getByText('best biryani near me')).toBeInTheDocument()
    expect(screen.getByText('group ke saath decide karna hai?')).toBeInTheDocument()
  })

  it('tapping a starter sends it to the concierge and hides the starters', async () => {
    getMock.mockResolvedValue({ results: [] })
    sendMock.mockResolvedValue(undefined)
    renderRoute(['/chat'])

    const starter = await screen.findByText('best biryani near me')
    fireEvent.click(starter)

    await waitFor(() => expect(sendMock).toHaveBeenCalledTimes(1))
    expect(sendMock.mock.calls[0][0]).toMatchObject({ message: 'best biryani near me' })
    // Conversation started → starters gone.
    await waitFor(() => expect(screen.queryByText('rooftop drinks')).not.toBeInTheDocument())
  })

  it('does NOT render starters when arriving via the hero (initial query)', async () => {
    getMock.mockResolvedValue({ results: [] })
    sendMock.mockResolvedValue(undefined)
    render(
      <MemoryRouter initialEntries={[{ pathname: '/chat', state: { initialQuery: 'cozy date night in bandra' } }]}>
        <ConciergeRoute />
      </MemoryRouter>,
    )
    await waitFor(() => expect(sendMock).toHaveBeenCalledTimes(1))
    expect(screen.queryByText('romantic dinner in bandra')).not.toBeInTheDocument()
    expect(screen.queryByText('rooftop drinks')).not.toBeInTheDocument()
  })
})

describe('ConciergeRoute — specific errors + one-tap retry', () => {
  it('an errored turn shows a friendly message + a retry that resends the last user message', async () => {
    getMock.mockResolvedValue({ results: [] })
    // First send: invoke the error handler with a raw fetch-failure message so
    // the bubble renders the friendly connection copy + the retry affordance.
    sendMock.mockImplementationOnce(async (_payload, handlers) => {
      handlers.error?.({ message: 'Failed to fetch' })
    })
    render(
      <MemoryRouter initialEntries={[{ pathname: '/chat', state: { initialQuery: 'rooftop with a view' } }]}>
        <ConciergeRoute />
      </MemoryRouter>,
    )

    // The first (errored) send fired from the hero handoff.
    await waitFor(() => expect(sendMock).toHaveBeenCalledTimes(1))
    // Friendly, specific copy — never a bare raw message.
    expect(await screen.findByText('Lost connection — tap to retry')).toBeInTheDocument()
    expect(screen.queryByText('Failed to fetch')).not.toBeInTheDocument()

    // Tapping retry resends the LAST user message.
    sendMock.mockResolvedValueOnce(undefined)
    fireEvent.click(screen.getByLabelText('Retry'))
    await waitFor(() => expect(sendMock).toHaveBeenCalledTimes(2))
    expect(sendMock.mock.calls[1][0]).toMatchObject({ message: 'rooftop with a view' })
    expect(trackMock).toHaveBeenCalledWith('concierge_retry', { query: 'rooftop with a view' })
  })

  it('passes through already-friendly backend copy (rate/budget) verbatim', async () => {
    getMock.mockResolvedValue({ results: [] })
    sendMock.mockImplementationOnce(async (_payload, handlers) => {
      handlers.error?.({ message: 'Too many messages — give it a sec.' })
    })
    render(
      <MemoryRouter initialEntries={[{ pathname: '/chat', state: { initialQuery: 'biryani' } }]}>
        <ConciergeRoute />
      </MemoryRouter>,
    )
    await waitFor(() => expect(sendMock).toHaveBeenCalledTimes(1))
    expect(await screen.findByText('Too many messages — give it a sec.')).toBeInTheDocument()
  })
})

describe('ConciergeRoute — live input + Stop button + status cue', () => {
  it('not streaming: renders the Send button and the input is NOT disabled', () => {
    streamState = { streaming: false, status: 'idle' }
    getMock.mockResolvedValue({ results: [] })
    renderRoute()

    // Send button present; Stop button absent.
    expect(screen.getByLabelText('Send')).toBeInTheDocument()
    expect(screen.queryByLabelText('Stop')).not.toBeInTheDocument()
    // Input stays live (typeable) even though this is the composer.
    expect(screen.getByLabelText('Message the concierge')).not.toBeDisabled()
  })

  it('streaming + sending: shows a status cue, keeps the input live, and the Stop button calls stop()', async () => {
    getMock.mockResolvedValue({ results: [] })
    // send() never resolves — the turn stays "in flight" with no tokens yet so
    // the empty trailing assistant bubble remains the streaming placeholder.
    sendMock.mockReturnValue(new Promise(() => {}))
    // Start NOT streaming so the auto-send appends the empty assistant turn,
    // then flip the hook into the live state and re-render the route.
    streamState = { streaming: false, status: 'idle' }
    const { rerender } = render(
      <MemoryRouter initialEntries={[{ pathname: '/chat', state: { initialQuery: 'rooftop with a view' } }]}>
        <ConciergeRoute />
      </MemoryRouter>,
    )
    await waitFor(() => expect(sendMock).toHaveBeenCalledTimes(1))

    streamState = { streaming: true, status: 'sending' }
    rerender(
      <MemoryRouter initialEntries={[{ pathname: '/chat', state: { initialQuery: 'rooftop with a view' } }]}>
        <ConciergeRoute />
      </MemoryRouter>,
    )

    // A friendly status cue (not a bare "…") renders on the placeholder bubble.
    await screen.findByText(/finding the perfect spot|tasting the options|scanning the area/)
    expect(screen.queryByText('…')).not.toBeInTheDocument()

    // Input remains live while it responds.
    expect(screen.getByLabelText('Message the concierge')).not.toBeDisabled()

    // The send button is now a Stop button; clicking it calls the hook's stop().
    const stopBtn = screen.getByLabelText('Stop')
    expect(stopBtn).toBeEnabled()
    expect(screen.queryByLabelText('Send')).not.toBeInTheDocument()
    fireEvent.click(stopBtn)
    expect(stopMock).toHaveBeenCalledTimes(1)
  })
})

describe('ConciergeRoute — "not this" card refinement', () => {
  it('tapping "not this" on a pick card tracks the reject + sends a re-pick message', async () => {
    getMock.mockResolvedValue({ results: [] })
    // The first (hero) send injects a pick card via the card handler so a
    // ConciergeCard renders with the wired onReject.
    sendMock.mockImplementationOnce(async (_payload, handlers) => {
      handlers.card?.({ recId: 1, pick: { slug: 'rasile', name: 'Rasile', area: 'Mira Road', bookingUrls: {} } })
    })
    render(
      <MemoryRouter initialEntries={[{ pathname: '/chat', state: { initialQuery: 'best biryani' } }]}>
        <ConciergeRoute />
      </MemoryRouter>,
    )
    await waitFor(() => expect(sendMock).toHaveBeenCalledTimes(1))

    // The pick card's "not this" affordance is present; tapping it fires the
    // reject signal + a refinement turn naming the rejected pick.
    // Cards now render in the ResultRail; PlaceCard labels the affordance 'not this'.
    const reject = (await screen.findAllByLabelText('not this'))[0]
    sendMock.mockResolvedValueOnce(undefined)
    fireEvent.click(reject)

    expect(trackMock).toHaveBeenCalledWith('concierge_reject', { slug: 'rasile' })
    await waitFor(() => expect(sendMock).toHaveBeenCalledTimes(2))
    expect(sendMock.mock.calls[1][0]).toMatchObject({ message: 'show me other options, not Rasile' })
  })
})

describe('ConciergeRoute — guaranteed fallback chips (never stuck)', () => {
  it('shows AREA fallback chips when the assistant asks for an area with no chips', async () => {
    getMock.mockResolvedValue({ results: [] })
    // The hero send streams a bare area question (plain text, NO chips event).
    sendMock.mockImplementationOnce(async (_payload, handlers) => {
      handlers.token?.({ text: 'Love that — which area are you in?' })
    })
    render(
      <MemoryRouter initialEntries={[{ pathname: '/chat', state: { initialQuery: 'something cheesy' } }]}>
        <ConciergeRoute />
      </MemoryRouter>,
    )
    await waitFor(() => expect(sendMock).toHaveBeenCalledTimes(1))
    // Area chips render even though the backend emitted no chips.
    const bandra = await screen.findByText('Bandra')
    expect(screen.getByText('Andheri')).toBeInTheDocument()
    expect(screen.getByText('near me')).toBeInTheDocument()

    // Tapping a real area sends the clean value; "near me" sends "near me".
    sendMock.mockResolvedValueOnce(undefined)
    fireEvent.click(bandra)
    await waitFor(() => expect(sendMock).toHaveBeenCalledTimes(2))
    expect(sendMock.mock.calls[1][0]).toMatchObject({ message: 'Bandra' })
  })

  it('strips the emoji label from "near me" chip and sends the clean intent', async () => {
    getMock.mockResolvedValue({ results: [] })
    requestLocationMock.mockResolvedValue({ lat: 19.07, lng: 72.87 })
    sendMock.mockImplementationOnce(async (_payload, handlers) => {
      handlers.token?.({ text: 'Which area should I look in?' })
    })
    render(
      <MemoryRouter initialEntries={[{ pathname: '/chat', state: { initialQuery: 'pizza' } }]}>
        <ConciergeRoute />
      </MemoryRouter>,
    )
    await waitFor(() => expect(sendMock).toHaveBeenCalledTimes(1))
    const nearMe = await screen.findByText('near me')
    sendMock.mockResolvedValueOnce(undefined)
    fireEvent.click(nearMe)
    await waitFor(() => expect(sendMock).toHaveBeenCalledTimes(2))
    // The clean "near me" value flows through the existing geolocation capture.
    expect(sendMock.mock.calls[1][0]).toMatchObject({ message: 'near me' })
    expect(requestLocationMock).toHaveBeenCalled()
  })

  it('shows FOOD fallback chips for a kind-of-food question with no chips', async () => {
    getMock.mockResolvedValue({ results: [] })
    sendMock.mockImplementationOnce(async (_payload, handlers) => {
      handlers.token?.({ text: 'Are you craving something savory or sweet?' })
    })
    render(
      <MemoryRouter initialEntries={[{ pathname: '/chat', state: { initialQuery: 'cheesy in bandra' } }]}>
        <ConciergeRoute />
      </MemoryRouter>,
    )
    await waitFor(() => expect(sendMock).toHaveBeenCalledTimes(1))
    expect(await screen.findByText('pizza')).toBeInTheDocument()
    expect(screen.getByText('dessert')).toBeInTheDocument()
  })

  it('prefers the LLM chips when they ARE emitted (no fallback)', async () => {
    getMock.mockResolvedValue({ results: [] })
    sendMock.mockImplementationOnce(async (_payload, handlers) => {
      handlers.token?.({ text: 'Which area?' })
      handlers.chips?.({ chips: ['Colaba', 'Worli'] })
    })
    render(
      <MemoryRouter initialEntries={[{ pathname: '/chat', state: { initialQuery: 'biryani' } }]}>
        <ConciergeRoute />
      </MemoryRouter>,
    )
    await waitFor(() => expect(sendMock).toHaveBeenCalledTimes(1))
    // LLM chips render; the default area-fallback chips do NOT.
    expect(await screen.findByText('Colaba')).toBeInTheDocument()
    expect(screen.getByText('Worli')).toBeInTheDocument()
    expect(screen.queryByText('Bandra')).not.toBeInTheDocument()
    expect(screen.queryByText('near me')).not.toBeInTheDocument()
  })

  it('does NOT show fallback chips when the last assistant turn is a statement', async () => {
    getMock.mockResolvedValue({ results: [] })
    sendMock.mockImplementationOnce(async (_payload, handlers) => {
      handlers.token?.({ text: 'Here is a great spot for you.' })
    })
    render(
      <MemoryRouter initialEntries={[{ pathname: '/chat', state: { initialQuery: 'biryani in bandra' } }]}>
        <ConciergeRoute />
      </MemoryRouter>,
    )
    await waitFor(() => expect(sendMock).toHaveBeenCalledTimes(1))
    await screen.findByText('Here is a great spot for you.')
    // No question → no fallback chips.
    expect(screen.queryByText('Bandra')).not.toBeInTheDocument()
    expect(screen.queryByText('surprise me')).not.toBeInTheDocument()
  })
})

describe('ConciergeRoute — no-match recovery chips', () => {
  it('shows recovery chips when a search returns no_match, and tapping loosens a constraint', async () => {
    getMock.mockResolvedValue({ results: [] })
    sendMock.mockImplementationOnce(async (_payload, handlers) => {
      handlers.token?.({ text: "I couldn't find a match for that here." })
      handlers.no_match?.({})
    })
    render(
      <MemoryRouter initialEntries={[{ pathname: '/chat', state: { initialQuery: 'vegan sushi in mira road' } }]}>
        <ConciergeRoute />
      </MemoryRouter>,
    )
    await waitFor(() => expect(sendMock).toHaveBeenCalledTimes(1))

    expect(await screen.findByText('anything good here')).toBeInTheDocument()
    expect(screen.getByText('forget the budget')).toBeInTheDocument()
    expect(screen.getByText('try nearby areas')).toBeInTheDocument()

    // Tapping sends the clean value as the next turn.
    sendMock.mockResolvedValueOnce(undefined)
    fireEvent.click(screen.getByText('anything good here'))
    await waitFor(() => expect(sendMock).toHaveBeenCalledTimes(2))
    expect(sendMock.mock.calls[1][0]).toMatchObject({ message: 'just show me the best place here, any cuisine' })
  })

  it('prefers the LLM chips over recovery chips when both arrive', async () => {
    getMock.mockResolvedValue({ results: [] })
    sendMock.mockImplementationOnce(async (_payload, handlers) => {
      handlers.no_match?.({})
      handlers.chips?.({ chips: ['Bandra instead', 'Andheri instead'] })
    })
    render(
      <MemoryRouter initialEntries={[{ pathname: '/chat', state: { initialQuery: 'sushi in mira road' } }]}>
        <ConciergeRoute />
      </MemoryRouter>,
    )
    await waitFor(() => expect(sendMock).toHaveBeenCalledTimes(1))
    expect(await screen.findByText('Bandra instead')).toBeInTheDocument()
    expect(screen.queryByText('anything good here')).toBeNull()
  })
})

describe('ConciergeRoute — refine deck under a pick', () => {
  it('renders the refine deck after a pick; a tap sends the clean suffix (no cumulative append)', async () => {
    getMock.mockResolvedValue({ results: [] })
    sendMock.mockImplementationOnce(async (_payload, handlers) => {
      handlers.card?.({ recId: 1, pick: { slug: 'rasile', name: 'Rasile', area: 'Mira Road', bookingUrls: {} } })
    })
    render(
      <MemoryRouter initialEntries={[{ pathname: '/chat', state: { initialQuery: 'biryani in bandra' } }]}>
        <ConciergeRoute />
      </MemoryRouter>,
    )
    await waitFor(() => expect(sendMock).toHaveBeenCalledTimes(1))

    const cheaper = await screen.findByRole('button', { name: 'cheaper' })
    sendMock.mockResolvedValueOnce(undefined)
    fireEvent.click(cheaper)
    await waitFor(() => expect(sendMock).toHaveBeenCalledTimes(2))
    // refine chip sends only the clean suffix — no cumulative append.
    expect(sendMock.mock.calls[1][0].message).toBe('something cheaper, under 500')
    expect(trackMock).toHaveBeenCalledWith('refine_used', { kind: 'deck' })
  })

  it('does NOT render the refine deck before any pick exists', async () => {
    getMock.mockResolvedValue({ results: [] })
    sendMock.mockImplementationOnce(async (_payload, handlers) => {
      handlers.token?.({ text: 'Which area are you in?' })
    })
    render(
      <MemoryRouter initialEntries={[{ pathname: '/chat', state: { initialQuery: 'biryani' } }]}>
        <ConciergeRoute />
      </MemoryRouter>,
    )
    await waitFor(() => expect(sendMock).toHaveBeenCalledTimes(1))
    await screen.findByText('Which area are you in?')
    expect(screen.queryByRole('button', { name: 'cheaper' })).toBeNull()
  })
})

describe('ConciergeRoute — voice input (mic)', () => {
  it('renders the mic when voice is supported and starts dictation on tap', () => {
    voiceSupported = true
    getMock.mockResolvedValue({ results: [] })
    renderRoute()

    const mic = screen.getByLabelText('Voice input')
    expect(mic).toBeInTheDocument()
    fireEvent.click(mic)
    expect(startDictationMock).toHaveBeenCalledTimes(1)
    // The handler fills the input from the transcript (no auto-send).
    const handlers = startDictationMock.mock.calls[0][0]
    act(() => handlers.onResult('rooftop with a view'))
    expect(screen.getByLabelText('Message the concierge')).toHaveValue('rooftop with a view')
    expect(sendMock).not.toHaveBeenCalled()
    // Now listening — the mic flips to a Stop-listening affordance.
    expect(screen.getByLabelText('Stop listening')).toBeInTheDocument()
  })

  it('does not render the mic when voice is unsupported', () => {
    voiceSupported = false
    getMock.mockResolvedValue({ results: [] })
    renderRoute()
    expect(screen.queryByLabelText('Voice input')).toBeNull()
    expect(screen.queryByLabelText('Stop listening')).toBeNull()
  })
})

describe('ConciergeRoute — conversation persistence + new chat', () => {
  it('restores a saved conversation on mount (no hero handoff)', async () => {
    getMock.mockResolvedValue({ results: [] })
    // A prior session: a user turn + an assistant reply persisted locally.
    loadedConversation = [
      { role: 'assistant', content: 'Hey — what are you in the mood for?' },
      { role: 'user', content: 'best biryani in bandra' },
      { role: 'assistant', content: 'Try Persian Darbar.' },
    ]
    renderRoute(['/chat'])

    // The restored turns render instead of just the seed greeting.
    expect(await screen.findByText('best biryani in bandra')).toBeInTheDocument()
    expect(screen.getByText('Try Persian Darbar.')).toBeInTheDocument()
    // A restored conversation has a user turn, so starters are hidden.
    expect(screen.queryByText('rooftop drinks')).not.toBeInTheDocument()
    // No hero auto-send fires when restoring.
    expect(sendMock).not.toHaveBeenCalled()
  })

  it('does NOT restore a saved conversation when arriving via the hero (initial query wins)', async () => {
    getMock.mockResolvedValue({ results: [] })
    sendMock.mockResolvedValue(undefined)
    loadedConversation = [{ role: 'user', content: 'stale old chat' }]
    render(
      <MemoryRouter initialEntries={[{ pathname: '/chat', state: { initialQuery: 'cozy date night' } }]}>
        <ConciergeRoute />
      </MemoryRouter>,
    )
    await waitFor(() => expect(sendMock).toHaveBeenCalledTimes(1))
    // The fresh hero query supersedes the stale saved conversation.
    expect(screen.getByText('cozy date night')).toBeInTheDocument()
    expect(screen.queryByText('stale old chat')).not.toBeInTheDocument()
  })

  it('persists the conversation (debounced) after a turn', async () => {
    vi.useFakeTimers()
    try {
      getMock.mockResolvedValue({ results: [] })
      sendMock.mockResolvedValue(undefined)
      render(
        <MemoryRouter initialEntries={[{ pathname: '/chat', state: { initialQuery: 'best biryani' } }]}>
          <ConciergeRoute />
        </MemoryRouter>,
      )
      // The auto-send is now DEFERRED via setTimeout(…, 0); advance the fake clock
      // so it fires (appending the user/assistant turns), then flush the 400ms
      // persistence debounce that those turns schedule so saveConversation runs.
      await act(async () => { vi.advanceTimersByTime(0); await Promise.resolve() })
      await act(async () => { vi.advanceTimersByTime(450); await Promise.resolve() })
      expect(saveConversationMock).toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  it('"new chat" clears storage + resets to the greeting and is accessible', async () => {
    getMock.mockResolvedValue({ results: [] })
    loadedConversation = [
      { role: 'user', content: 'best biryani in bandra' },
      { role: 'assistant', content: 'Try Persian Darbar.' },
    ]
    renderRoute(['/chat'])
    await screen.findByText('best biryani in bandra')

    fireEvent.click(screen.getByLabelText('New chat'))

    // Storage forgotten; the restored turns are gone, the greeting is back.
    expect(clearConversationMock).toHaveBeenCalled()
    expect(screen.queryByText('best biryani in bandra')).not.toBeInTheDocument()
    expect(trackMock).toHaveBeenCalledWith('concierge_new_chat', {})
  })

  it('renders an accessible back-to-home link in the header', () => {
    getMock.mockResolvedValue({ results: [] })
    renderRoute(['/chat'])
    const back = screen.getByLabelText('Back to home')
    expect(back).toBeInTheDocument()
    expect(back).toHaveAttribute('href', '/')
  })
})

describe('ConciergeRoute — denied location permission is not a silent dead end', () => {
  function typeAndSend(value) {
    const input = screen.getByLabelText('Message the concierge')
    fireEvent.change(input, { target: { value } })
    fireEvent.click(screen.getByLabelText('Send'))
  }

  it('denied permission: does NOT call requestLocation, shows the settings guidance note, and still sends', async () => {
    getMock.mockResolvedValue({ results: [] })
    sendMock.mockResolvedValue(undefined)
    queryLocationPermissionStateMock.mockResolvedValue('denied')
    renderRoute()

    typeAndSend('best biryani near me')

    await waitFor(() => expect(sendMock).toHaveBeenCalledTimes(1))
    // requestLocation must never be called when the permission is already denied.
    expect(requestLocationMock).not.toHaveBeenCalled()
    // The tracking event still fires.
    expect(trackMock).toHaveBeenCalledWith('concierge_near_me_denied', { trigger: 'near_me' })
    // A brief, non-technical note appears (no unblock-steps disclosure).
    expect(await screen.findByText(/location's off/i)).toBeInTheDocument()
    expect(screen.queryByText(/settings|enable|unblock|address bar/i)).not.toBeInTheDocument()
    // The send still fires — searching without coords.
    const ctx = sendMock.mock.calls[0][0].context
    expect(ctx.lat).toBeUndefined()
    expect(ctx.lng).toBeUndefined()
  })

  it('prompt permission: requestLocation IS called (existing flow unchanged)', async () => {
    getMock.mockResolvedValue({ results: [] })
    sendMock.mockResolvedValue(undefined)
    queryLocationPermissionStateMock.mockResolvedValue('prompt')
    requestLocationMock.mockResolvedValue({ lat: 19.07, lng: 72.87 })
    renderRoute()

    typeAndSend('cheap eats near me')

    await waitFor(() => expect(sendMock).toHaveBeenCalledTimes(1))
    // prompt state → browser prompt fired → coords captured.
    expect(requestLocationMock).toHaveBeenCalled()
    expect(sendMock.mock.calls[0][0].context).toMatchObject({ lat: 19.07, lng: 72.87 })
    // No settings-guidance note.
    expect(screen.queryByText(/Location is blocked/)).not.toBeInTheDocument()
  })
})

describe('ConciergeRoute — single chip source: card + RefineDeck suppresses fallback chips', () => {
  it('after a card turn (idle), fallback chips are suppressed (RefineDeck is the affordance)', async () => {
    getMock.mockResolvedValue({ results: [] })
    // The turn emits a card + a trailing clarifying question (no LLM chips).
    // Without the fix this would render BOTH the RefineDeck AND fallback chips.
    sendMock.mockImplementationOnce(async (_payload, handlers) => {
      handlers.card?.({ recId: 1, pick: { slug: 'rasile', name: 'Rasile', area: 'Mira Road', bookingUrls: {} } })
      handlers.token?.({ text: 'Want me to check other areas?' })
    })
    render(
      <MemoryRouter initialEntries={[{ pathname: '/chat', state: { initialQuery: 'biryani in bandra' } }]}>
        <ConciergeRoute />
      </MemoryRouter>,
    )
    await waitFor(() => expect(sendMock).toHaveBeenCalledTimes(1))
    // The card rendered — RefineDeck is present.
    expect(await screen.findByRole('button', { name: 'cheaper' })).toBeInTheDocument()
    // No fallback chips because a card turn is the last turn and the turn is idle.
    expect(screen.queryByText('Bandra')).not.toBeInTheDocument()
    expect(screen.queryByText('near me')).not.toBeInTheDocument()
  })

  it('no_match turn after an old card: recovery chips still show (card from previous turn does not suppress)', async () => {
    getMock.mockResolvedValue({ results: [] })
    // First turn: delivers a card.
    sendMock.mockImplementationOnce(async (_payload, handlers) => {
      handlers.card?.({ recId: 1, pick: { slug: 'rasile', name: 'Rasile', area: 'Mira Road', bookingUrls: {} } })
    })
    render(
      <MemoryRouter initialEntries={[{ pathname: '/chat', state: { initialQuery: 'biryani in bandra' } }]}>
        <ConciergeRoute />
      </MemoryRouter>,
    )
    await waitFor(() => expect(sendMock).toHaveBeenCalledTimes(1))
    await screen.findByRole('button', { name: 'cheaper' })

    // Second turn: no_match — the previous card is still in msgs but this turn has no card.
    sendMock.mockImplementationOnce(async (_payload, handlers) => {
      handlers.token?.({ text: "I couldn't find a match for that here." })
      handlers.no_match?.({})
    })
    const input = screen.getByLabelText('Message the concierge')
    fireEvent.change(input, { target: { value: 'vegan sushi here' } })
    fireEvent.click(screen.getByLabelText('Send'))

    await waitFor(() => expect(sendMock).toHaveBeenCalledTimes(2))
    // Recovery chips render — this turn had no card, so suppression must not trigger.
    expect(await screen.findByText('anything good here')).toBeInTheDocument()
    expect(screen.getByText('forget the budget')).toBeInTheDocument()
  })

  it('after a card turn the bottom chip row is empty — even LLM chips (RefineDeck owns it)', async () => {
    // Live-test 2026-06-11: RefineDeck + ContextBar + LLM chips stacked three
    // rows of taps. After a card, the RefineDeck is the single action surface.
    getMock.mockResolvedValue({ results: [] })
    sendMock.mockImplementationOnce(async (_payload, handlers) => {
      handlers.card?.({ recId: 1, pick: { slug: 'rasile', name: 'Rasile', area: 'Mira Road', bookingUrls: {} } })
      handlers.chips?.({ chips: ['try Bandra instead', 'try Andheri instead'] })
    })
    render(
      <MemoryRouter initialEntries={[{ pathname: '/chat', state: { initialQuery: 'biryani' } }]}>
        <ConciergeRoute />
      </MemoryRouter>,
    )
    await waitFor(() => expect(sendMock).toHaveBeenCalledTimes(1))
    await screen.findByText('Rasile')
    expect(screen.queryByText('try Bandra instead')).not.toBeInTheDocument()
    expect(screen.queryByText('try Andheri instead')).not.toBeInTheDocument()
  })

  it('no-card turn with a clarifying question still shows fallback chips', async () => {
    getMock.mockResolvedValue({ results: [] })
    sendMock.mockImplementationOnce(async (_payload, handlers) => {
      handlers.token?.({ text: 'Which area are you in?' })
    })
    render(
      <MemoryRouter initialEntries={[{ pathname: '/chat', state: { initialQuery: 'biryani' } }]}>
        <ConciergeRoute />
      </MemoryRouter>,
    )
    await waitFor(() => expect(sendMock).toHaveBeenCalledTimes(1))
    // No card → fallback chips must still appear.
    expect(await screen.findByText('Bandra')).toBeInTheDocument()
    expect(screen.getByText('near me')).toBeInTheDocument()
  })

  it('renderRich turns the voice markdown into emphasis, not raw asterisks', () => {
    const { container } = render(<div>{renderRich('Try the **dim sum** and *char siu* — solid.')}</div>)
    expect(container.querySelector('strong').textContent).toBe('dim sum')
    expect(container.querySelector('em').textContent).toBe('char siu')
    expect(container.textContent).not.toMatch(/\*/)         // no raw asterisks
    expect(container.textContent).toBe('Try the dim sum and char siu — solid.')
    // plain text (no markdown) passes through untouched
    expect(renderRich('just plain text')).toBe('just plain text')
  })
})

describe('ConciergeRoute — show more extends the rail in place', () => {
  it('tapping show more appends the next page of cards to the SAME rail', async () => {
    getMock.mockResolvedValue({ results: [] })
    sendMock.mockImplementationOnce(async (_payload, handlers) => {
      handlers.card?.({
        recId: 1,
        pick: { slug: 'a', name: 'Mandala Pot', area: 'Bhayandar West', bookingUrls: {} },
        backups: [{ slug: 'b', name: 'Bang Tan Shefs', area: 'Mira Road', bookingUrls: {} }],
        tierInfo: { tier: 'here', area: 'mira road' },
      })
      handlers.token?.({ text: 'here you go' })
    })
    postMock.mockResolvedValueOnce({
      pick: { slug: 'c', name: 'Oeshi Bistro', area: 'Mira Bhayandar', bookingUrls: {} },
      backups: [{ slug: 'd', name: 'Sigdi', area: 'Mira Bhayandar', bookingUrls: {} }],
    })
    render(
      <MemoryRouter initialEntries={[{ pathname: '/chat', state: { initialQuery: 'sushi mira road' } }]}>
        <ConciergeRoute />
      </MemoryRouter>,
    )
    await waitFor(() => expect(sendMock).toHaveBeenCalledTimes(1))
    await screen.findByText('Mandala Pot')

    fireEvent.click(screen.getByRole('button', { name: /show more/i }))
    await waitFor(() => expect(postMock).toHaveBeenCalledTimes(1))
    expect(postMock.mock.calls[0][0]).toBe('/recommend')
    expect(postMock.mock.calls[0][1]).toMatchObject({ excludeSlugs: ['a', 'b'] })

    // the SAME rail now contains the new cards
    expect(await screen.findByText('Oeshi Bistro')).toBeInTheDocument()
    expect(screen.getByText('Sigdi')).toBeInTheDocument()
  })
})
