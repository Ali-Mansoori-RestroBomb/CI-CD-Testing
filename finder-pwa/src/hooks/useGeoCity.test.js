import { renderHook, waitFor } from '@testing-library/react'
import { vi, describe, it, expect, beforeEach } from 'vitest'
import { setConsent, clearConsent } from '../lib/consent.js'
import { useGeoCity } from './useGeoCity'

describe('useGeoCity', () => {
  beforeEach(() => {
    localStorage.clear()
    global.fetch = vi.fn().mockResolvedValue({
      ok: true, json: async () => ({ city: 'mumbai', isLive: true, message: 'live' })
    })
  })

  it('returns mumbai when geolocation succeeds in Bandra bbox', async () => {
    setConsent({ location: true })
    const geoMock = vi.fn((onSuccess) => onSuccess({ coords: { latitude: 19.06, longitude: 72.83 } }))
    Object.defineProperty(global.navigator, 'geolocation', {
      value: { getCurrentPosition: geoMock }, configurable: true
    })
    const { result } = renderHook(() => useGeoCity())
    await waitFor(() => expect(result.current.city).toBe('mumbai'))
    expect(result.current.isLive).toBe(true)
  })

  it('returns state=denied when permission denied', async () => {
    setConsent({ location: true })
    const geoMock = vi.fn((_, onErr) => onErr({ code: 1, message: 'denied' }))
    Object.defineProperty(global.navigator, 'geolocation', {
      value: { getCurrentPosition: geoMock }, configurable: true
    })
    const { result } = renderHook(() => useGeoCity())
    await waitFor(() => expect(result.current.state).toBe('denied'))
  })

  // --- Consent gating tests ---

  it('does NOT call getCurrentPosition when location consent is absent', async () => {
    clearConsent()
    const geoMock = vi.fn()
    Object.defineProperty(global.navigator, 'geolocation', {
      value: { getCurrentPosition: geoMock }, configurable: true
    })
    const { result } = renderHook(() => useGeoCity())
    // Give effect time to run
    await waitFor(() => expect(result.current.state).not.toBe('loading'))
    expect(geoMock).not.toHaveBeenCalled()
  })

  it('returns idle state (no city) when location consent is absent', async () => {
    clearConsent()
    const geoMock = vi.fn()
    Object.defineProperty(global.navigator, 'geolocation', {
      value: { getCurrentPosition: geoMock }, configurable: true
    })
    const { result } = renderHook(() => useGeoCity())
    await waitFor(() => expect(result.current.state).not.toBe('loading'))
    expect(result.current.city).toBeNull()
  })

  it('calls getCurrentPosition when location consent is granted', async () => {
    setConsent({ location: true })
    const geoMock = vi.fn((onSuccess) => onSuccess({ coords: { latitude: 19.06, longitude: 72.83 } }))
    Object.defineProperty(global.navigator, 'geolocation', {
      value: { getCurrentPosition: geoMock }, configurable: true
    })
    const { result } = renderHook(() => useGeoCity())
    await waitFor(() => expect(result.current.city).toBe('mumbai'))
    expect(geoMock).toHaveBeenCalledOnce()
  })
})
