// Web-push opt-in for the PWA. Requests Notification permission, subscribes via
// the service worker's PushManager using the VAPID public key from the brain,
// and registers the subscription. Phase 2 of the notification system.
import { finderStorage } from '../storage/finderStorage'

const BASE = import.meta.env.VITE_FINDER_API || ''

export function pushSupported() {
  return typeof navigator !== 'undefined'
    && 'serviceWorker' in navigator
    && 'PushManager' in window
    && 'Notification' in window
}

function urlB64ToUint8Array(base64) {
  const padding = '='.repeat((4 - (base64.length % 4)) % 4)
  const b64 = (base64 + padding).replace(/-/g, '+').replace(/_/g, '/')
  const raw = atob(b64)
  const arr = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i += 1) arr[i] = raw.charCodeAt(i)
  return arr
}

// { supported, permission: 'default'|'granted'|'denied'|'unsupported', subscribed }
export async function getPushState() {
  if (!pushSupported()) return { supported: false, permission: 'unsupported', subscribed: false }
  let subscribed = false
  try {
    const reg = await navigator.serviceWorker.getRegistration()
    const sub = reg && (await reg.pushManager.getSubscription())
    subscribed = !!sub
  } catch { /* ignore */ }
  return { supported: true, permission: Notification.permission, subscribed }
}

// Returns { ok, reason? }. reason ∈ unsupported | denied | default | not-configured | error.
export async function enablePush() {
  if (!pushSupported()) return { ok: false, reason: 'unsupported' }
  try {
    const permission = await Notification.requestPermission()
    if (permission !== 'granted') return { ok: false, reason: permission }   // denied | default

    const reg = await navigator.serviceWorker.ready
    const res = await fetch(`${BASE}/finder/push/public-key`)
    const { publicKey, configured } = await res.json()
    if (!configured || !publicKey) return { ok: false, reason: 'not-configured' }

    let sub = await reg.pushManager.getSubscription()
    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlB64ToUint8Array(publicKey),
      })
    }
    await fetch(`${BASE}/finder/push/subscribe`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-finder-device-id': finderStorage.getDeviceId() || '' },
      body: JSON.stringify({ subscription: sub.toJSON() }),
    })
    return { ok: true }
  } catch (e) {
    return { ok: false, reason: 'error', detail: e?.message }
  }
}

export async function disablePush() {
  try {
    const reg = await navigator.serviceWorker.getRegistration()
    const sub = reg && (await reg.pushManager.getSubscription())
    if (sub) {
      await fetch(`${BASE}/finder/push/unsubscribe`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ endpoint: sub.endpoint }),
      }).catch(() => {})
      await sub.unsubscribe()
    }
  } catch { /* ignore */ }
  return { ok: true }
}
