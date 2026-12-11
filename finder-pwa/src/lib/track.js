// Phase D1 — finder event tracking. Fire-and-forget, batched, never blocks UX.
// Buffers events in memory and flushes via navigator.sendBeacon (survives page
// close/navigation) on a timer + on pagehide/visibility-hidden. deviceId rides
// in the body because sendBeacon can't set custom headers.
import { finderStorage } from '../storage/finderStorage'
import { hasConsent } from './consent.js'

const ENDPOINT = `${import.meta.env.VITE_FINDER_API || ''}/finder/events`
const FLUSH_MS = 4000
const MAX_BATCH = 50

let buffer = []
let timer = null

function flush() {
  if (!buffer.length) return
  const batch = { deviceId: finderStorage.getDeviceId(), viewerId: finderStorage.getViewerId(), events: buffer.slice(0, MAX_BATCH) }
  buffer = buffer.slice(MAX_BATCH)
  const body = JSON.stringify(batch)
  try {
    // sendBeacon is the most reliable on unload; fall back to keepalive fetch.
    if (navigator.sendBeacon) {
      const ok = navigator.sendBeacon(ENDPOINT, new Blob([body], { type: 'application/json' }))
      if (!ok) throw new Error('beacon refused')
    } else {
      fetch(ENDPOINT, { method: 'POST', body, keepalive: true, headers: { 'Content-Type': 'application/json' } })
    }
  } catch {
    // last resort — keepalive fetch; swallow everything (analytics never breaks UX)
    try {
      fetch(ENDPOINT, { method: 'POST', body, keepalive: true, headers: { 'Content-Type': 'application/json' } })
    } catch { /* give up silently */ }
  }
  if (buffer.length) scheduleFlush()
}

function scheduleFlush() {
  if (timer) return
  timer = setTimeout(() => { timer = null; flush() }, FLUSH_MS)
}

/**
 * track('search_submitted', { rawQuery, area }) — enqueue an event.
 * Common props pulled to top-level columns: restaurantId, area, cuisines, query.
 */
export function track(type, props = {}) {
  if (!type) return
  if (!hasConsent('analytics')) return false
  const { restaurantId, area, cuisines, query, ...rest } = props
  buffer.push({
    type,
    sessionId: finderStorage.getSessionId(),
    viewerId: finderStorage.getViewerId(),
    restaurantId: restaurantId || null,
    area: area || null,
    cuisines: cuisines || null,
    query: query ? String(query).slice(0, 400) : null,
    source: typeof location !== 'undefined' ? location.pathname : null,
    props: rest,
    ts: Date.now(),
  })
  if (buffer.length >= MAX_BATCH) flush()
  else scheduleFlush()
  return true
}

// Fire one search_impression per restaurant shown in a result list (pick=0,
// backups=1..N). v1: counts 'rendered in the response list', not viewport-visible.
export function trackImpressions(rec, source) {
  if (!rec) return
  const items = [rec.pick, ...(rec.backups || [])].filter(Boolean)
  items.forEach((it, i) => {
    if (it.slug) track('search_impression', { restaurantId: it.slug, resultPosition: i, source })
  })
}

// Flush whatever's buffered when the tab is hidden or closing.
if (typeof window !== 'undefined') {
  const onHide = () => { if (document.visibilityState === 'hidden') flush() }
  window.addEventListener('pagehide', flush)
  document.addEventListener('visibilitychange', onHide)
}
