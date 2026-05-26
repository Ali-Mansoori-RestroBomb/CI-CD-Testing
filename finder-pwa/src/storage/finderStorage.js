const KEY_DEVICE = 'finder_device_id'
const KEY_LANG   = 'finder_language_pref'
const KEY_SCORE  = 'finder_score_cache'

export const finderStorage = {
  getDeviceId: () => localStorage.getItem(KEY_DEVICE),
  setDeviceId: (id) => localStorage.setItem(KEY_DEVICE, id),
  getLanguage: () => localStorage.getItem(KEY_LANG) || 'en',
  setLanguage: (l) => localStorage.setItem(KEY_LANG, l),
  getScore: () => Number(localStorage.getItem(KEY_SCORE) || 0),
  setScore: (s) => localStorage.setItem(KEY_SCORE, String(s)),
  clear: () => [KEY_DEVICE, KEY_LANG, KEY_SCORE].forEach(k => localStorage.removeItem(k))
}
