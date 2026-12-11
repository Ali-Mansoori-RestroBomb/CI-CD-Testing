import { render, screen, fireEvent, waitFor, act } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const requestLocationMock = vi.fn()
const queryPermMock = vi.fn()
vi.mock('../../lib/geolocate', () => ({
  requestLocation: (...a) => requestLocationMock(...a),
  queryLocationPermissionState: (...a) => queryPermMock(...a),
}))
vi.mock('../../lib/track', () => ({ track: vi.fn() }))

import { LocationSoftAsk } from './LocationSoftAsk'
import { __test as gate } from '../../lib/locationAsk'

describe('LocationSoftAsk — double opt-in (spec §7)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    localStorage.removeItem(gate.KEY)
    sessionStorage.removeItem('rf_locask_seen')
    requestLocationMock.mockReset()
    queryPermMock.mockReset()
  })
  afterEach(() => vi.useRealTimers())

  async function mount() {
    render(<LocationSoftAsk />)
    // let the permission query resolve, then the show-delay timer fire
    await act(async () => { await Promise.resolve() })
    await act(async () => { vi.advanceTimersByTime(2100) })
  }

  it("permission 'prompt' → ask card; Allow fires the real browser prompt", async () => {
    queryPermMock.mockResolvedValue('prompt')
    requestLocationMock.mockResolvedValue({ lat: 19.2, lng: 72.8 })
    await mount()
    expect(screen.getByText(/aas-paas ke spots/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /allow location/i }))
    await act(async () => { await Promise.resolve() })
    expect(requestLocationMock).toHaveBeenCalledTimes(1)
  })

  it("permission 'denied' → unlock mode with platform steps, no prompt attempt", async () => {
    queryPermMock.mockResolvedValue('denied')
    await mount()
    expect(screen.getByText(/location is blocked/i)).toBeInTheDocument()
    expect(screen.getByTestId('unlock-steps').textContent).toMatch(/Location/)
    expect(requestLocationMock).not.toHaveBeenCalled()
  })

  it("permission 'granted' → renders nothing", async () => {
    queryPermMock.mockResolvedValue('granted')
    await mount()
    expect(screen.queryByText(/aas-paas/)).not.toBeInTheDocument()
  })

  it('dismissed → snoozed, not shown again within the ~daily cooldown', async () => {
    queryPermMock.mockResolvedValue('prompt')
    await mount()
    fireEvent.click(screen.getByRole('button', { name: /not now/i }))
    const rec = JSON.parse(localStorage.getItem(gate.KEY))
    expect(rec.snoozedAt).toBeGreaterThan(0)
    // gate function: within cooldown → false; after cooldown → true
    const { shouldShowLocAsk } = await import('../../lib/locationAsk')
    expect(shouldShowLocAsk('prompt', rec.snoozedAt + 1000, rec)).toBe(false)
    expect(shouldShowLocAsk('prompt', rec.snoozedAt + gate.COOLDOWN_MS + 1000, rec)).toBe(true)
  })

  it("'don't ask again' is permanent", async () => {
    queryPermMock.mockResolvedValue('prompt')
    await mount()
    fireEvent.click(screen.getByRole('button', { name: /don.t ask again/i }))
    const { shouldShowLocAsk, readLocAsk } = await import('../../lib/locationAsk')
    expect(shouldShowLocAsk('prompt', Date.now() + gate.COOLDOWN_MS * 99, readLocAsk())).toBe(false)
  })
})
