import { describe, it, expect, vi, afterEach } from 'vitest'
import { requestLocation, isNearMeIntent } from './geolocate'

const origGeo = navigator.geolocation

afterEach(() => {
  // Restore navigator.geolocation between cases.
  Object.defineProperty(navigator, 'geolocation', { value: origGeo, configurable: true })
})

function setGeolocation(value) {
  Object.defineProperty(navigator, 'geolocation', { value, configurable: true })
}

describe('isNearMeIntent', () => {
  it('matches the near-me variants', () => {
    for (const t of ['near me', 'nearme', 'nearby', 'near by', 'around me', 'close by', 'closest', 'near here', '📍 near me', 'best biryani near me']) {
      expect(isNearMeIntent(t)).toBe(true)
    }
  })
  it('does not match unrelated text', () => {
    for (const t of ['romantic dinner in bandra', 'cheap thali in andheri', '', null, undefined]) {
      expect(isNearMeIntent(t)).toBe(false)
    }
  })
})

describe('requestLocation', () => {
  it('resolves { lat, lng } when the browser returns a position', async () => {
    setGeolocation({
      getCurrentPosition: (ok) => ok({ coords: { latitude: 19.07, longitude: 72.87 } }),
    })
    await expect(requestLocation()).resolves.toEqual({ lat: 19.07, lng: 72.87 })
  })

  it('resolves null when the user denies (error callback)', async () => {
    setGeolocation({
      getCurrentPosition: (_ok, err) => err({ code: 1, message: 'denied' }),
    })
    await expect(requestLocation()).resolves.toBeNull()
  })

  it('resolves null when geolocation is unsupported', async () => {
    setGeolocation(undefined)
    await expect(requestLocation()).resolves.toBeNull()
  })

  it('resolves null when getCurrentPosition throws synchronously', async () => {
    setGeolocation({ getCurrentPosition: () => { throw new Error('boom') } })
    await expect(requestLocation()).resolves.toBeNull()
  })
})
