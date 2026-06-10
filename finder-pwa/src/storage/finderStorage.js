const KEY_DEVICE = 'finder_device_id'
const KEY_LANG   = 'finder_language_pref'
const KEY_SCORE  = 'finder_score_cache'
const KEY_SESSION = 'finder_session_id'
const KEY_PLATE  = 'finder_plate'
const KEY_VIEWER = 'finder_viewer_id'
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
  clear: () => [KEY_DEVICE, KEY_LANG, KEY_SCORE, KEY_PLATE].forEach(k => localStorage.removeItem(k))
}
