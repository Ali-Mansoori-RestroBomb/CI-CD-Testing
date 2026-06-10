// Visit-intent loop client — "i'm going", "did you go?" confirm, and the
// in-app check-in fallback. All anonymous (device-id scoped). Fire-and-forget.
import { finderStorage } from '../storage/finderStorage'

const BASE = import.meta.env.VITE_FINDER_API || ''
const dev = () => finderStorage.getDeviceId() || ''

export async function markGoing(slug, name, area) {
  try {
    await fetch(`${BASE}/finder/intent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-finder-device-id': dev() },
      body: JSON.stringify({ slug, name, area }),
    })
    return true
  } catch { return false }
}

export async function confirmVisit(slug, went, vibeTag, name) {
  try {
    await fetch(`${BASE}/finder/intent/confirm`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-finder-device-id': dev() },
      body: JSON.stringify({ slug, went, vibeTag, name }),
    })
    return true
  } catch { return false }
}

// Going-intents old enough to ask about (the in-app "did you go?" fallback for
// users without push). Returns [{ slug, name, area }].
export async function getPendingCheckins() {
  try {
    const r = await fetch(`${BASE}/finder/intent/pending`, { headers: { 'x-finder-device-id': dev() } })
    const d = await r.json()
    return Array.isArray(d.pending) ? d.pending : []
  } catch { return [] }
}
