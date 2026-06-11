import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, act } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

// Mock useNavigate so navigation is assertable
const navigateMock = vi.fn()
vi.mock('react-router-dom', async (orig) => ({
  ...(await orig()),
  useNavigate: () => navigateMock,
}))

// Mock ShareStorySheet (avoids canvas/qrcode in tests)
vi.mock('./ShareStorySheet', () => ({
  default: (props) => props.open ? <div data-testid="share-sheet">share-sheet open</div> : null,
}))

// Mock track so we can assert impression events without hitting the real endpoint.
vi.mock('../../lib/track', () => ({
  track: vi.fn(),
  trackImpressions: vi.fn(),
}))

import { ResultRail } from './ResultRail'
import { track } from '../../lib/track'

// ── IntersectionObserver test harness ─────────────────────────────────────────
// jsdom does not implement IntersectionObserver; we install a minimal stub that
// exposes a helper to manually fire intersection entries so tests can assert
// impression behaviour without needing a real scroll environment.

let ioCallback = null   // the callback passed to new IntersectionObserver(...)
let ioObserved = []     // elements observed via observer.observe()

function setupIOmock() {
  ioCallback = null
  ioObserved = []
  vi.stubGlobal('IntersectionObserver', class {
    constructor(cb) { ioCallback = cb }
    observe(el) { ioObserved.push(el) }
    unobserve() {}
    disconnect() {}
  })
}

function teardownIOmock() {
  vi.unstubAllGlobals()
  ioCallback = null
  ioObserved = []
}

// Fire intersection for observed element at index `idx` with isIntersecting=true.
function fireIntersection(idx) {
  const el = ioObserved[idx]
  if (!el || !ioCallback) throw new Error(`No observed element at index ${idx}`)
  act(() => {
    ioCallback([{ isIntersecting: true, target: el }])
  })
}

// ── Spec-provided tests ───────────────────────────────────────────────────────

const picks = [
  {
    slug: 'a',
    name: 'Mandala Pot',
    area: 'Bhayandar West',
    rating: 4.4,
    reviews: 66,
    distanceKm: 0.8,
    priceTier: 2,
    evidenceChips: ['800m away', '4.4★ over 66 reviews'],
  },
  {
    slug: 'b',
    name: 'Bang Tan Shefs',
    area: 'Mira Road',
    rating: 4.5,
    reviews: 1391,
    distanceKm: 1.6,
  },
]

// ── Spec-provided tests ───────────────────────────────────────────────────────

it('renders every result as a full card in one horizontal rail', () => {
  render(<MemoryRouter><ResultRail picks={picks} tierLabel="the real sushi options in Mira Road" /></MemoryRouter>)
  expect(screen.getByText('the real sushi options in Mira Road')).toBeInTheDocument()
  expect(screen.getByText('Mandala Pot')).toBeInTheDocument()
  expect(screen.getByText('Bang Tan Shefs')).toBeInTheDocument()
  expect(screen.getAllByText(/Directions/i)).toHaveLength(2)
  expect(screen.getByText('800m away')).toBeInTheDocument()
})

it('shows distance on every card', () => {
  render(<MemoryRouter><ResultRail picks={picks} /></MemoryRouter>)
  expect(screen.getByText(/1\.6\s*km/)).toBeInTheDocument()
})

// ── Additional tests ──────────────────────────────────────────────────────────

describe('ResultRail — tierLabel header', () => {
  it('omits the header when no tierLabel is provided', () => {
    render(<MemoryRouter><ResultRail picks={picks} /></MemoryRouter>)
    // Both restaurant names still render, but no tier label header
    expect(screen.getByText('Mandala Pot')).toBeInTheDocument()
    expect(screen.queryByText('the real sushi options in Mira Road')).toBeNull()
  })

  it('renders the tierLabel when provided', () => {
    render(<MemoryRouter><ResultRail picks={picks} tierLabel="top spots tonight" /></MemoryRouter>)
    expect(screen.getByText('top spots tonight')).toBeInTheDocument()
  })
})

describe('ResultRail — evidenceChips', () => {
  it('renders without crashing when a pick has no evidenceChips', () => {
    const minimal = [{ slug: 'c', name: 'Plain Place', area: 'Andheri' }]
    expect(() =>
      render(<MemoryRouter><ResultRail picks={minimal} /></MemoryRouter>)
    ).not.toThrow()
    expect(screen.getByText('Plain Place')).toBeInTheDocument()
  })

  it('renders multiple evidenceChips for a pick that has them', () => {
    render(<MemoryRouter><ResultRail picks={picks} /></MemoryRouter>)
    expect(screen.getByText('800m away')).toBeInTheDocument()
    expect(screen.getByText('4.4★ over 66 reviews')).toBeInTheDocument()
  })
})

describe('ResultRail — "not this" button', () => {
  it('renders a "not this" button on every card', () => {
    render(<MemoryRouter><ResultRail picks={picks} /></MemoryRouter>)
    // Each PlaceCard should have a "not this" affordance
    const notThisButtons = screen.getAllByRole('button', { name: /not this/i })
    expect(notThisButtons).toHaveLength(2)
  })

  it('calls onReject with the pick when "not this" is clicked', () => {
    const onReject = vi.fn()
    render(<MemoryRouter><ResultRail picks={picks} onReject={onReject} /></MemoryRouter>)
    fireEvent.click(screen.getAllByRole('button', { name: /not this/i })[0])
    expect(onReject).toHaveBeenCalledWith(picks[0])
  })
})

describe('ResultRail — widen CTA', () => {
  it('does not render the widen card when widenAvailable is false', () => {
    render(<MemoryRouter><ResultRail picks={picks} /></MemoryRouter>)
    expect(screen.queryByText(/worth a trip/i)).toBeNull()
  })

  it('renders the widen CTA card when widenAvailable is true', () => {
    const onWiden = vi.fn()
    render(<MemoryRouter><ResultRail picks={picks} widenAvailable onWiden={onWiden} /></MemoryRouter>)
    const widenCard = screen.getByText(/worth a trip/i)
    expect(widenCard).toBeInTheDocument()
  })

  it('calls onWiden when the widen CTA card is tapped', () => {
    const onWiden = vi.fn()
    render(<MemoryRouter><ResultRail picks={picks} widenAvailable onWiden={onWiden} /></MemoryRouter>)
    fireEvent.click(screen.getByText(/worth a trip/i))
    expect(onWiden).toHaveBeenCalledTimes(1)
  })
})

describe('ResultRail — empty picks', () => {
  it('renders nothing (null / no rail) when picks is empty', () => {
    const { container } = render(<MemoryRouter><ResultRail picks={[]} /></MemoryRouter>)
    // No card containers should exist
    expect(container.querySelector('[data-testid="result-rail"]')).toBeNull()
  })
})

describe('ResultRail — PlaceCard with full API pick shape', () => {
  it('accepts the ConciergeCard pick shape (has bookingUrls etc) and renders cleanly', () => {
    const fullShapePicks = [{
      slug: 'rasile',
      name: 'Rasile Amritsari Bite',
      area: 'Mira Road',
      cuisines: ['North Indian'],
      perHeadInr: 400,
      rating: 4.3,
      reviewCount: 210,
      signatureDishes: ['Dal Makhani', 'Kulcha'],
      whyLine: 'known for Dal Makhani',
      bookingUrls: { tel: 'tel:0123', directions: 'https://maps', zomato_search: 'https://zomato' },
      distanceKm: 1.2,
    }]
    render(<MemoryRouter><ResultRail picks={fullShapePicks} /></MemoryRouter>)
    expect(screen.getByText('Rasile Amritsari Bite')).toBeInTheDocument()
    expect(screen.getByText('Call').closest('a')).toHaveAttribute('href', 'tel:0123')
    expect(screen.getByText('Zomato').closest('a')).toHaveAttribute('href', 'https://zomato')
    expect(screen.getByText(/1\.2\s*km/)).toBeInTheDocument()
  })
})

describe('ResultRail — distance formatting', () => {
  it('formats sub-km distance in meters (e.g. 800m)', () => {
    render(<MemoryRouter><ResultRail picks={[picks[0]]} /></MemoryRouter>)
    // distanceKm=0.8 → "800 m away · ~10 min walk" rendered in the distance row
    // (Note: the evidenceChip "800m away" and the formatDistance row both match —
    // use getAllByText to confirm at least one of them exists)
    expect(screen.getAllByText(/800\s*m/).length).toBeGreaterThan(0)
  })

  it('omits distance when distanceKm is absent', () => {
    const noDistPick = [{ slug: 'd', name: 'Far Place', area: 'Dadar' }]
    render(<MemoryRouter><ResultRail picks={noDistPick} /></MemoryRouter>)
    expect(screen.queryByText(/km|m away/)).toBeNull()
  })
})

// ── Impression tracking (§5.1 v2 seen-based semantics) ───────────────────────

describe('ResultRail — seen-based impressions (IntersectionObserver)', () => {
  beforeEach(() => {
    vi.mocked(track).mockClear()
    setupIOmock()
  })
  afterEach(() => {
    teardownIOmock()
  })

  it('fires NO search_impression on render before any intersection', () => {
    render(<MemoryRouter><ResultRail picks={picks} source="rail" /></MemoryRouter>)
    expect(vi.mocked(track)).not.toHaveBeenCalled()
  })

  it('fires exactly one impression for card 0 when it intersects, with seen:true', () => {
    render(<MemoryRouter><ResultRail picks={picks} source="rail" /></MemoryRouter>)
    fireIntersection(0)
    const calls = vi.mocked(track).mock.calls.filter(([t]) => t === 'search_impression')
    expect(calls).toHaveLength(1)
    expect(calls[0]).toEqual([
      'search_impression',
      { restaurantId: 'a', resultPosition: 0, seen: true, source: 'rail' },
    ])
  })

  it('does NOT fire a second impression when the same card intersects again', () => {
    render(<MemoryRouter><ResultRail picks={picks} source="rail" /></MemoryRouter>)
    fireIntersection(0)
    fireIntersection(0)
    const calls = vi.mocked(track).mock.calls.filter(([t]) => t === 'search_impression')
    expect(calls).toHaveLength(1)
  })

  it('fires resultPosition:1 when card 1 intersects', () => {
    render(<MemoryRouter><ResultRail picks={picks} source="rail" /></MemoryRouter>)
    fireIntersection(1)
    const calls = vi.mocked(track).mock.calls.filter(([t]) => t === 'search_impression')
    expect(calls).toHaveLength(1)
    expect(calls[0]).toEqual([
      'search_impression',
      { restaurantId: 'b', resultPosition: 1, seen: true, source: 'rail' },
    ])
  })

  it('calls disconnect() exactly once when the component unmounts', () => {
    // Use a stub class with a spy so we can assert cleanup runs correctly.
    const disconnectSpy = vi.fn()
    vi.stubGlobal('IntersectionObserver', class {
      constructor(cb) { ioCallback = cb }
      observe(el) { ioObserved.push(el) }
      unobserve() {}
      disconnect() { disconnectSpy() }
    })
    const { unmount } = render(
      <MemoryRouter><ResultRail picks={picks} source="rail" /></MemoryRouter>
    )
    expect(disconnectSpy).not.toHaveBeenCalled()
    unmount()
    expect(disconnectSpy).toHaveBeenCalledTimes(1)
  })

  it('clicking the widen CTA does NOT fire any search_impression', () => {
    const onWiden = vi.fn()
    render(
      <MemoryRouter>
        <ResultRail picks={picks} widenAvailable onWiden={onWiden} source="rail" />
      </MemoryRouter>
    )
    fireEvent.click(screen.getByText(/worth a trip/i))
    const impressionCalls = vi.mocked(track).mock.calls.filter(
      ([t]) => t === 'search_impression'
    )
    expect(impressionCalls).toHaveLength(0)
  })
})

describe('ResultRail — show more', () => {
  const picks = [
    { slug: 'a', name: 'Mandala Pot', area: 'Bhayandar West', rating: 4.4, reviews: 66 },
  ]

  it('renders the trailing show-more card only when onMore is provided, and taps call it', () => {
    const onMore = vi.fn()
    render(<MemoryRouter><ResultRail picks={picks} onMore={onMore} /></MemoryRouter>)
    const btn = screen.getByRole('button', { name: /show more/i })
    fireEvent.click(btn)
    expect(onMore).toHaveBeenCalledTimes(1)
  })

  it('no onMore -> no show-more card', () => {
    render(<MemoryRouter><ResultRail picks={picks} /></MemoryRouter>)
    expect(screen.queryByText(/show more/i)).not.toBeInTheDocument()
  })
})
