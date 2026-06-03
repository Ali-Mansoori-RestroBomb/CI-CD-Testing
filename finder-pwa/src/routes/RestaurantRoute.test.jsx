import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor, fireEvent } from '@testing-library/react'
import { MemoryRouter, Routes, Route } from 'react-router-dom'

// ShareStorySheet is mocked so the test doesn't pull canvas/qrcode in. It just
// records the props it last received.
const shareProps = { current: null }
vi.mock('../components/finder/ShareStorySheet', () => ({
  default: (props) => {
    shareProps.current = props
    return props.open ? <div data-testid="share-sheet">share-sheet open</div> : null
  },
}))

// ── Mocks ──────────────────────────────────────────────────────────────
const getMock = vi.fn()
const postMock = vi.fn()
vi.mock('../hooks/useFinderAPI', () => ({
  useFinderAPI: () => ({ get: getMock, post: postMock }),
}))
vi.mock('../lib/track', () => ({ track: vi.fn() }))
// Auth / session / score hooks — minimal stubs so the detail page renders.
vi.mock('../hooks/useFinderAuth', () => ({ useFinderAuth: () => ({ user: null }) }))
vi.mock('../hooks/useScore', () => ({ useScore: () => ({ refresh: vi.fn() }) }))
vi.mock('../context/FinderSessionContext', () => ({
  useFinderSession: () => ({ state: { draft: { occasion: 'friends' } } }),
}))
// Login prompt — never dismissed by default; render nothing.
vi.mock('../components/finder/LoginPrompt', () => ({
  LoginPrompt: () => null,
  isDismissed: () => false,
}))

import RestaurantRoute from './RestaurantRoute.jsx'

function renderAt() {
  return render(
    <MemoryRouter initialEntries={['/r/bastian-bandra']}>
      <Routes>
        <Route path="/r/:slug" element={<RestaurantRoute />} />
      </Routes>
    </MemoryRouter>,
  )
}

const baseDoc = {
  slug: 'bastian-bandra',
  name: 'Bastian',
  area: 'Bandra West',
  cuisines: ['Seafood'],
  priceBand: 'premium',
  attributes: {},
  google: { rating: 4.5, reviewCount: 1200, photoUrls: [] },
  bookingUrls: {},
}

beforeEach(() => {
  getMock.mockReset()
  postMock.mockReset()
})

describe('RestaurantRoute deep-dive sections', () => {
  it('renders what-to-order / what-people-say / google link when synthesis present', async () => {
    getMock.mockResolvedValue({
      ...baseDoc,
      googleReviewsUrl: 'https://maps.google.com/?cid=123',
      reviewSynthesis: {
        whatPeopleSay: 'Loved for the butter garlic crabs; service slow on weekends.',
        whatToOrder: [{ dish: 'Butter Garlic Crab', why: 'praised in 40+ reviews' }],
        headsUp: ['Reserve on weekends'],
        basedOnReviewCount: 240,
      },
    })
    renderAt()
    await waitFor(() => expect(screen.getByText('Bastian')).toBeInTheDocument())
    expect(screen.getByText('↓ what to order')).toBeInTheDocument()
    expect(screen.getByText('Butter Garlic Crab')).toBeInTheDocument()
    expect(screen.getByText('↓ what people say')).toBeInTheDocument()
    expect(screen.getByText(/Loved for the butter garlic crabs/)).toBeInTheDocument()
    expect(screen.getByText('↓ heads-up')).toBeInTheDocument()
    expect(screen.getByText('Reserve on weekends')).toBeInTheDocument()
    const link = screen.getByText('read reviews on Google ↗')
    expect(link).toBeInTheDocument()
    expect(link.closest('a')).toHaveAttribute('href', 'https://maps.google.com/?cid=123')
  })

  it('falls back to enrichment dish chips when synthesis absent', async () => {
    getMock.mockResolvedValue({
      ...baseDoc,
      attributes: { must_try_dish: 'Truffle Pizza', signature_dishes: ['Sushi'] },
      reviewSynthesis: null,
    })
    renderAt()
    await waitFor(() => expect(screen.getByText('Bastian')).toBeInTheDocument())
    expect(screen.getByText('↓ what to order')).toBeInTheDocument()
    expect(screen.getByText('Truffle Pizza')).toBeInTheDocument()
    expect(screen.getByText('Sushi')).toBeInTheDocument()
    // No synthesis → these sections absent
    expect(screen.queryByText('↓ what people say')).toBeNull()
    expect(screen.queryByText('↓ heads-up')).toBeNull()
  })

  it('renders the page with no synthesis and no dishes (graceful degradation)', async () => {
    getMock.mockResolvedValue({ ...baseDoc, attributes: {}, reviewSynthesis: null })
    renderAt()
    await waitFor(() => expect(screen.getByText('Bastian')).toBeInTheDocument())
    // All deep-dive sections absent — no crash, basics still show
    expect(screen.queryByText('↓ what to order')).toBeNull()
    expect(screen.queryByText('↓ what people say')).toBeNull()
    expect(screen.queryByText('↓ heads-up')).toBeNull()
  })

  it('opens the Share-to-Story sheet with the doc when the button is clicked', async () => {
    shareProps.current = null
    getMock.mockResolvedValue({ ...baseDoc, reviewSynthesis: null })
    renderAt()
    await waitFor(() => expect(screen.getByText('Bastian')).toBeInTheDocument())
    // Sheet starts closed
    expect(screen.queryByTestId('share-sheet')).toBeNull()
    fireEvent.click(screen.getByText('↑ share to story'))
    expect(screen.getByTestId('share-sheet')).toBeInTheDocument()
    expect(shareProps.current.open).toBe(true)
    expect(shareProps.current.doc.slug).toBe('bastian-bandra')
  })
})
