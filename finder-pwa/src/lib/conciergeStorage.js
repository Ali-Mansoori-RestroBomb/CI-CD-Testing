// Concierge conversation persistence (local-only, DPDP-light). Survives a
// refresh so the chat isn't nuked. We keep this small + quota-safe: cap to the
// last ~20 turns, guard the serialized size (~50KB), and drop the oldest turns
// (oldest cards first) when over budget. Everything is wrapped in try/catch so
// a private-mode/quota-exceeded localStorage or an SSR (no `window`) can't crash.
const KEY = 'finder_concierge_chat'

// Keep at most this many turns. New chats stay tiny; long sessions get trimmed
// from the front so localStorage doesn't bloat over time.
const MAX_TURNS = 20
// Hard ceiling on the serialized JSON. If the capped msgs still exceed this,
// we drop the oldest entries (preferring cards, which carry the heaviest rec
// blobs) until we're under budget or run out of droppable history.
const MAX_BYTES = 50 * 1024

function byteLength(str) {
  try { return new Blob([str]).size } catch { return str.length }
}

// Trim to MAX_TURNS, then shrink under MAX_BYTES by dropping oldest entries —
// cards first (heaviest), else the oldest message. Always keeps ≥1 entry so a
// round-trip restores *something* renderable.
function fitToBudget(msgs) {
  let list = msgs.slice(-MAX_TURNS)
  let json = JSON.stringify(list)
  while (byteLength(json) > MAX_BYTES && list.length > 1) {
    // Prefer evicting the oldest card (the bulky rec); else the oldest msg.
    const cardIdx = list.findIndex(m => m && m.card)
    list = cardIdx >= 0
      ? [...list.slice(0, cardIdx), ...list.slice(cardIdx + 1)]
      : list.slice(1)
    json = JSON.stringify(list)
  }
  return { list, json }
}

// Restore a previously saved conversation, or null when none/invalid/unavailable.
export function loadConversation() {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed) || parsed.length === 0) return null
    // Defensive: only keep well-shaped turns ({role, content?|card?}).
    const clean = parsed.filter(m => m && (m.role === 'user' || m.role === 'assistant'))
    return clean.length ? clean : null
  } catch {
    return null
  }
}

// Persist the conversation (capped + size-guarded). No-op on any failure.
export function saveConversation(msgs) {
  try {
    if (!Array.isArray(msgs) || msgs.length === 0) { clearConversation(); return }
    const { json } = fitToBudget(msgs)
    localStorage.setItem(KEY, json)
  } catch {
    // Quota exceeded / unavailable — drop persistence silently. The in-memory
    // conversation keeps working; only the cross-refresh restore is lost.
  }
}

// Forget the saved conversation (the "🗑 new chat" control).
export function clearConversation() {
  try { localStorage.removeItem(KEY) } catch { /* unavailable — nothing to clear */ }
}
