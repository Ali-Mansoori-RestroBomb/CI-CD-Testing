// Gating for the location "soft-ask" — same double opt-in pattern as pushAsk
// (spec §7): our own re-showable card, the real browser prompt only ever fires
// from its Allow tap (a user gesture). Re-asks ~daily until granted or the
// user opts out; a hard-denied browser state switches the card to unlock-steps
// mode (we can't re-prompt, but we can point at the exact setting).

const KEY = 'finder_loc_ask'
const COOLDOWN_MS = 20 * 60 * 60 * 1000   // ~daily, mirrors pushAsk

export function readLocAsk() {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || 'null')
    if (v && typeof v === 'object') return { snoozedAt: 0, ...v }
  } catch { /* corrupt/quota */ }
  return { snoozedAt: 0 }
}

function write(obj) {
  try { localStorage.setItem(KEY, JSON.stringify(obj)) } catch { /* quota */ }
  return obj
}

export function recordLocAskSnoozed(now = Date.now()) {
  return write({ ...readLocAsk(), snoozedAt: now })
}

export function recordLocAskNever() {
  return write({ ...readLocAsk(), neverAgain: true })
}

export function recordLocAskResolved() {
  return write({ ...readLocAsk(), resolved: true })
}

// permState: 'granted' | 'denied' | 'prompt' | 'unknown'
export function shouldShowLocAsk(permState, now = Date.now(), rec = readLocAsk()) {
  if (permState === 'granted') return false
  if (rec.resolved || rec.neverAgain) return false
  return now - (rec.snoozedAt || 0) > COOLDOWN_MS
}

// Platform-specific unlock steps for the hard-denied state. We cannot open the
// browser's permission window programmatically — we point at it precisely.
// Detect the specific browser on iOS because Settings paths differ per app.
export function unlockSteps(ua = navigator.userAgent) {
  if (/iphone|ipad|ipod/i.test(ua)) {
    if (/CriOS/i.test(ua)) {
      // Chrome on iOS
      return 'iPhone par: Settings → Chrome → Location → While Using. Phir page reload karo.'
    }
    if (/FxiOS/i.test(ua)) {
      // Firefox on iOS
      return 'iPhone par: Settings → Firefox → Location → While Using. Phir page reload karo.'
    }
    if (/EdgiOS/i.test(ua)) {
      // Edge on iOS
      return 'iPhone par: Settings → Edge → Location → While Using. Phir page reload karo.'
    }
    // Default: Safari on iOS
    return 'iPhone par: Settings → Safari → Location → Allow. Ya Safari mein aA menu → Website Settings → Location.'
  }
  // Android / desktop Chrome
  return 'address bar ke lock icon ya controls icon pe tap karo → Site Settings → Location → Allow.'
}

export const __test = { KEY, COOLDOWN_MS }
