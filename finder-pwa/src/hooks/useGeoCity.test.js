import { renderHook, waitFor } from '@testing-library/react'
import { vi, describe, it, expect, beforeEach } from 'vitest'
import { useGeoCity } from './useGeoCity'

describe('useGeoCity', () => {
  beforeEach(() => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true, json: async () => ({ city: 'mumbai', isLive: true, message: 'live' })
    })
  })

  it('returns mumbai when geolocation succeeds in Bandra bbox', async () => {
    const geoMock = vi.fn((onSuccess) => onSuccess({ coords: { latitude: 19.06, longitude: 72.83 } }))
    Object.defineProperty(global.navigator, 'geolocation', {
      value: { getCurrentPosition: geoMock }, configurable: true
    })
    const { result } = renderHook(() => useGeoCity())
    await waitFor(() => expect(result.current.city).toBe('mumbai'))
    expect(result.current.isLive).toBe(true)
  })

  it('returns state=denied when permission denied', async () => {
    const geoMock = vi.fn((_, onErr) => onErr({ code: 1, message: 'denied' }))
    Object.defineProperty(global.navigator, 'geolocation', {
      value: { getCurrentPosition: geoMock }, configurable: true
    })
    const { result } = renderHook(() => useGeoCity())
    await waitFor(() => expect(result.current.state).toBe('denied'))
  })
})
