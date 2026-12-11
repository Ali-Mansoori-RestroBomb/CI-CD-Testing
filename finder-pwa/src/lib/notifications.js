// In-app notification store — a tiny external store (useSyncExternalStore) that
// holds a persisted feed (the bell/center) plus an ephemeral toast queue. Web
// push (Phase 2) will feed into the same notify() so closed-app and open-app
// notifications share one surface.
import { useSyncExternalStore } from 'react'

const KEY = 'rf_notifications'
const MAX = 50

function load() {
  try {
    const raw = localStorage.getItem(KEY)
    const arr = raw ? JSON.parse(raw) : []
    return Array.isArray(arr) ? arr : []
  } catch { return [] }
}

let items = load()      // persisted feed: [{ id, type, title, body, ts, read, link, dedupeKey }]
let toasts = []         // ephemeral: same shape, auto-dismissed by the Toaster
const subs = new Set()

let snapshot = build()
function build() {
  return { items, toasts, unread: items.filter((i) => !i.read).length }
}
function commit({ persist = true } = {}) {
  if (persist) {
    try { localStorage.setItem(KEY, JSON.stringify(items.slice(0, MAX))) } catch { /* quota / private mode */ }
  }
  snapshot = build()
  subs.forEach((fn) => fn())
}

let seq = 0
function uid() { seq += 1; return `${Date.now().toString(36)}_${seq}` }

// Add a notification. `dedupeKey` replaces an existing entry with the same key
// (e.g. repeated group updates collapse into one). `toast:false` adds to the
// feed silently (no transient popup) — used when restoring or for low-priority.
export function notify({ type = 'info', title, body = '', link, icon, dedupeKey, toast = true, ts } = {}) {
  if (!title) return null
  const n = { id: uid(), type, title, body, link, icon, dedupeKey, ts: ts || Date.now(), read: false }
  if (dedupeKey) items = items.filter((i) => i.dedupeKey !== dedupeKey)
  items = [n, ...items].slice(0, MAX)
  if (toast) toasts = [...toasts, n]
  commit()
  return n.id
}

export function dismissToast(id) { toasts = toasts.filter((t) => t.id !== id); commit({ persist: false }) }
export function markRead(id) { items = items.map((i) => (i.id === id ? { ...i, read: true } : i)); commit() }
export function markAllRead() { items = items.map((i) => ({ ...i, read: true })); commit() }
export function removeNotification(id) { items = items.filter((i) => i.id !== id); commit() }
export function clearAll() { items = []; commit() }

export function subscribe(fn) { subs.add(fn); return () => subs.delete(fn) }
export function getSnapshot() { return snapshot }

// React binding. Returns { items, toasts, unread } — a stable reference between
// changes, so it's safe for useSyncExternalStore.
export function useNotifications() {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}
