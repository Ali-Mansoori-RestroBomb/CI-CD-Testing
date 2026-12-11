// Gating for the push "soft-ask" (the double opt-in pattern every serious push
// product uses — OneSignal, Pushpad, Pinterest…).
//
// WHY a soft-ask instead of the native prompt directly: the browser's OS prompt
// is a ONE-SHOT. Once a user blocks it, Notification.requestPermission() returns
// 'denied' forever and can never be shown again from code. Safari/Firefox also
// refuse to show it without a user gesture, and Chrome silently downgrades sites
// that prompt without engagement. So we show OUR OWN card (cost-free, re-showable)
// and only fire the real OS prompt from its Enable tap — never cold.
//
// Because the card is ours, we CAN re-ask: this gates it to once per ~day until
// the user either enables it or explicitly says "don't ask again". Push is the
// product's main re-engagement lever, so the cadence is intentionally assertive.
//
// Pure-ish: reads/writes one localStorage key and takes `now` for tests.

const KEY = 'finder_push_ask'
const COOLDOWN_MS = 20 * 60 * 60 * 1000   // ~daily: re-ask on the next session after ~20h

// { snoozedAt, resolved?, neverAgain? }
export function readPushAsk() {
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

// "not now" — snooze for one cooldown, then ask again. No cap: we keep asking
// (daily) until the user enables or opts out.
export function recordPushAskSnoozed(now = Date.now()) {
  return write({ ...readPushAsk(), snoozedAt: now })
}

// Explicit "don't ask again" — the escape hatch. Required: it's what keeps Chrome
// from flagging us as abusive and keeps the prompt consent-compliant.
export function recordPushAskNever() {
  return write({ ...readPushAsk(), neverAgain: true })
}

// User enabled push — never ask again.
export function recordPushAskResolved() {
  return write({ ...readPushAsk(), resolved: true })
}

// Should we show the soft-ask card now?
//   pushState = { supported, permission, subscribed } from getPushState()
export function shouldShowPushAsk(pushState, now = Date.now(), rec = readPushAsk()) {
  if (!pushState || !pushState.supported) return false
  if (pushState.permission !== 'default') return false   // granted or denied → never ask (denied is permanent)
  if (pushState.subscribed) return false
  if (rec.resolved || rec.neverAgain) return false
  if (rec.snoozedAt && now - rec.snoozedAt < COOLDOWN_MS) return false
  return true
}

export const __test = { KEY, COOLDOWN_MS }
