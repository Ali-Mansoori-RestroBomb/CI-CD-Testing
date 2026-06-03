import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

// ── Mocks ──────────────────────────────────────────────────────────────
const navigateMock = vi.fn()
vi.mock('react-router-dom', async (orig) => ({
  ...(await orig()),
  useNavigate: () => navigateMock,
}))
// Geo "ready + live" so the coverage-miss redirect never fires during the test.
vi.mock('../hooks/useGeoCity', () => ({
  useGeoCity: () => ({ state: 'ready', city: 'mumbai', isLive: true, message: '', lat: null, lng: null }),
}))
vi.mock('../context/FinderSessionContext', () => ({
  useFinderSession: () => ({ state: { draft: { mood: [] } }, dispatch: vi.fn() }),
}))
const trackMock = vi.fn()
vi.mock('../lib/track', () => ({ track: (...a) => trackMock(...a) }))

import WelcomeRoute from './WelcomeRoute.jsx'

function renderRoute() {
  return render(
    <MemoryRouter initialEntries={['/']}>
      <WelcomeRoute />
    </MemoryRouter>,
  )
}

beforeEach(() => {
  navigateMock.mockReset()
  trackMock.mockReset()
})

describe('WelcomeRoute — hero box is the primary concierge entry', () => {
  it('submitting the hero search navigates to /chat with the typed text as initialQuery', () => {
    renderRoute()
    const input = screen.getByRole('textbox')
    fireEvent.change(input, { target: { value: 'cozy date night in bandra' } })
    fireEvent.keyDown(input, { key: 'Enter' })

    expect(navigateMock).toHaveBeenCalledWith('/chat', {
      state: { initialQuery: 'cozy date night in bandra' },
    })
    // It must NOT fall back to the single-shot /find recommend path.
    expect(navigateMock).not.toHaveBeenCalledWith(expect.stringContaining('/find'))
  })

  it('does not render a separate "ask the concierge" demoted link (hero IS the concierge)', () => {
    renderRoute()
    expect(screen.queryByText(/ask the concierge/i)).not.toBeInTheDocument()
  })

  it('keeps the guided "step through it" secondary flow', () => {
    renderRoute()
    expect(screen.getByText(/step through it/i)).toBeInTheDocument()
  })

  it('the "decide together" entry opens the group-decision flow', () => {
    renderRoute()
    fireEvent.click(screen.getByText(/decide together/i))
    expect(navigateMock).toHaveBeenCalledWith('/group/new')
    expect(trackMock).toHaveBeenCalledWith('group_start', { source: 'home' })
  })
})
