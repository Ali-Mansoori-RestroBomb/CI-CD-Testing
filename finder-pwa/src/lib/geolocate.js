// On-demand GPS capture. Wraps navigator.geolocation.getCurrentPosition in a
// promise that NEVER rejects — it resolves { lat, lng } on success and null on
// denial / error / unsupported / timeout. Used by the concierge's "near me"
// flow: the explicit user action (tapping/saying "near me") IS the location
// consent, so the caller persists location consent and then calls this to fire
// the browser permission prompt on demand (not just on mount).

// near-me intent: typed text OR a tapped "📍 near me" chip should trigger a GPS
// capture before the message is sent to the concierge.
export const NEAR_ME_RE = /\b(near\s?me|nearby|near\s?by|around me|close by|closest|near here)\b/i

export function isNearMeIntent(text) {
  return NEAR_ME_RE.test(String(text || ''))
}

// Resolves { lat, lng } or null. Optional timeout (ms) caps how long we wait
// for a fix before giving up (resolves null) so the send is never blocked.
export function requestLocation({ timeout = 10_000, maximumAge = 5 * 60_000 } = {}) {
  return new Promise((resolve) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      resolve(null)
      return
    }
    let settled = false
    const done = (v) => { if (!settled) { settled = true; resolve(v) } }
    try {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const lat = pos?.coords?.latitude
          const lng = pos?.coords?.longitude
          if (typeof lat === 'number' && typeof lng === 'number') done({ lat, lng })
          else done(null)
        },
        () => done(null),          // denial / position-unavailable / timeout
        { timeout, maximumAge },
      )
    } catch {
      done(null)                   // some environments throw synchronously
    }
  })
}

// True when the browser geolocation permission is ALREADY granted (no prompt
// needed) — so we can auto-capture coords for a location-aware search without
// re-prompting the diner. Resolves false when the API is unavailable/blocked.
export async function locationPermissionGranted() {
  try {
    if (typeof navigator === 'undefined' || !navigator.permissions?.query) return false
    const p = await navigator.permissions.query({ name: 'geolocation' })
    return p.state === 'granted'
  } catch {
    return false
  }
}

// Returns 'granted' | 'denied' | 'prompt' | 'unknown'.
// Used by the concierge near-me flow to distinguish a denied permission (where
// calling requestLocation() is pointless and we should surface settings guidance)
// from a promptable one (where we should fire the browser permission prompt).
export async function queryLocationPermissionState() {
  try {
    if (typeof navigator === 'undefined' || !navigator.permissions?.query) return 'unknown'
    const p = await navigator.permissions.query({ name: 'geolocation' })
    return p.state
  } catch {
    return 'unknown'
  }
}
