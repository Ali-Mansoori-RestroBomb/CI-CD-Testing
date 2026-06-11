// First-timer guideway (spec §6.5): contextual one-time tips, persisted so
// each fires exactly once ever. Hinglish+English by design — the audience
// codeswitches, the tips should too.

const PREFIX = 'rf_tip_'

export const TIPS = {
  first_rail:
    'swipe karke baaki options dekho — ya mujhse kuch bhi poochho in places ke baare mein 👇',
  first_widen:
    "tap 'worth a trip' when nearby is thin — I'll only show far places that genuinely deserve the ride.",
}

// Return the tip text the FIRST time `key` fires; null ever after.
export function nextTip(key) {
  const text = TIPS[key]
  if (!text) return null
  try {
    if (localStorage.getItem(PREFIX + key)) return null
    localStorage.setItem(PREFIX + key, '1')
    return text
  } catch {
    return null
  }
}

export function seenAll() {
  try {
    return Object.keys(TIPS).every((k) => localStorage.getItem(PREFIX + k))
  } catch {
    return false
  }
}

// Test/dev helper — clear all tip flags.
export function resetTips() {
  try {
    Object.keys(TIPS).forEach((k) => localStorage.removeItem(PREFIX + k))
  } catch { /* noop */ }
}
