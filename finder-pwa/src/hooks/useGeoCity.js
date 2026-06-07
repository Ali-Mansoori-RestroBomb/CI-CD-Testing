import { useEffect, useState } from 'react'
import { hasConsent } from '../lib/consent.js'

const initial = { state: 'idle', city: null, isLive: false, message: '', lat: null, lng: null }

export function useGeoCity() {
  const [s, setS] = useState(initial)

  useEffect(() => {
    if (!hasConsent('location')) {
      setS({ ...initial, state: 'idle' })
      return
    }
    if (!navigator.geolocation) {
      setS({ ...initial, state: 'unsupported' })
      return
    }
    setS(prev => ({ ...prev, state: 'loading' }))
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const { latitude, longitude } = pos.coords
        try {
          const res = await fetch('/finder/coverage/check', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ lat: latitude, lng: longitude })
          })
          const data = await res.json()
          setS({ state: 'ready', city: data.city, isLive: data.isLive, message: data.message, lat: latitude, lng: longitude })
        } catch (e) {
          setS({ ...initial, state: 'error', message: e.message })
        }
      },
      (err) => setS({ ...initial, state: err.code === 1 ? 'denied' : 'error', message: err.message }),
      { timeout: 10_000, maximumAge: 5 * 60_000 }
    )
  }, [])

  return s
}
