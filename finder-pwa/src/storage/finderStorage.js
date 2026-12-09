const KEY_DEVICE = 'finder_device_id'
const KEY_LANG   = 'finder_language_pref'
const KEY_SCORE  = 'finder_score_cache'
const KEY_SESSION = 'finder_session_id'
const KEY_PLATE  = 'finder_plate'
const KEY_VIEWER = 'finder_viewer_id'
const KEY_AREA   = 'finder_saved_area'   // the diner's remembered area (GPS-blocked fallback)
const KEY_GEO    = 'finder_pinned_geo'   // a precise {lat,lng} the diner set on the map (GPS-blocked)
const VIEWER_TTL_MS = 30 * 24 * 60 * 60 * 1000

function randomId() {
  return crypto.randomUUID
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(16).slice(2)}`
}

export const finderStorage = {
  getDeviceId: () => localStorage.getItem(KEY_DEVICE),
  setDeviceId: (id) => localStorage.setItem(KEY_DEVICE, id),
  getLanguage: () => localStorage.getItem(KEY_LANG) || 'en',
  setLanguage: (l) => localStorage.setItem(KEY_LANG, l),
  getScore: () => Number(localStorage.getItem(KEY_SCORE) || 0),
  setScore: (s) => localStorage.setItem(KEY_SCORE, String(s)),
  getPlate: () => {
    try { return JSON.parse(localStorage.getItem(KEY_PLATE) || 'null') } catch { return null }
  },
  setPlate: (p) => {
    try { localStorage.setItem(KEY_PLATE, JSON.stringify(p)) } catch { /* quota/SSR */ }
  },
  // Remembered area — used as the search location ONLY when live GPS isn't available,
  // and always shown to the diner so they can change it when they're somewhere else.
  getArea: () => {
    const a = localStorage.getItem(KEY_AREA)
    return a && a.trim() ? a : null
  },
  setArea: (a) => {
    try {
      if (a && String(a).trim()) localStorage.setItem(KEY_AREA, String(a).trim())
    } catch { /* quota/SSR */ }
  },
  // A precise location the diner pinned on the map — used like GPS when the browser
  // won't give us GPS. {lat, lng} or null.
  getPinnedGeo: () => {
    try {
      const g = JSON.parse(localStorage.getItem(KEY_GEO) || 'null')
      return (g && typeof g.lat === 'number' && typeof g.lng === 'number') ? g : null
    } catch { return null }
  },
  setPinnedGeo: (g) => {
    try {
      if (g && typeof g.lat === 'number' && typeof g.lng === 'number') {
        localStorage.setItem(KEY_GEO, JSON.stringify({ lat: g.lat, lng: g.lng }))
      }
    } catch { /* quota/SSR */ }
  },
  // Per-tab conversation id so the backend can merge follow-up refinements
  // ("cheaper", "in Lower Parel instead") with the previous query (A3.1).
  // sessionStorage → survives in-tab navigation, resets on a new tab/session.
  getSessionId: () => {
    let v = sessionStorage.getItem(KEY_SESSION)
    if (!v) { v = randomId(); sessionStorage.setItem(KEY_SESSION, v) }
    return v
  },
  getViewerId: () => {
    try {
      const raw = JSON.parse(localStorage.getItem(KEY_VIEWER) || 'null')
      if (raw && raw.id && (Date.now() - raw.at) < VIEWER_TTL_MS) return raw.id
      const id = randomId()
      localStorage.setItem(KEY_VIEWER, JSON.stringify({ id, at: Date.now() }))
      return id
    } catch { return null }
  },
  clear: () => [KEY_DEVICE, KEY_LANG, KEY_SCORE, KEY_PLATE, KEY_AREA, KEY_GEO].forEach(k => localStorage.removeItem(k))
}
