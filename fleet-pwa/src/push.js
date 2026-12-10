/**
 * Rider delivery alerts. Modelled on client/src/utils/ownerPush.js, but the VAPID
 * key comes from the server (GET /rider/push-config) — the Fleet app has no
 * build-time env of its own.nnjjj
 */

function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = window.atob(base64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; ++i) out[i] = raw.charCodeAt(i);
  return out;
}

export function isPushSupported() {
  return typeof Notification !== 'undefined'
    && typeof navigator !== 'undefined'
    && 'serviceWorker' in navigator
    && typeof window !== 'undefined'
    && 'PushManager' in window;
}

export function pushPermission() {
  return typeof Notification !== 'undefined' ? Notification.permission : 'denied';
}

/**
 * Ask, subscribe, and register with the server.
 * @returns {Promise<{ok: true} | {ok: false, error: string}>}
 */
export async function enableRiderPush(getConfig, postSubscription) {
  if (!isPushSupported()) return { ok: false, error: 'Alerts are not supported on this device' };
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') return { ok: false, error: 'Notification permission denied' };

  const cfg = await getConfig();
  if (!cfg?.vapidPublicKey) return { ok: false, error: 'Alerts are not configured on the server' };

  const reg = await navigator.serviceWorker.register('/sw.js');
  await navigator.serviceWorker.ready;
  const existing = await reg.pushManager.getSubscription();
  const sub = existing || await reg.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: urlBase64ToUint8Array(cfg.vapidPublicKey),
  });
  const json = sub?.toJSON ? sub.toJSON() : null;
  if (!json?.keys?.p256dh || !json?.keys?.auth) return { ok: false, error: 'Could not create a subscription' };
  await postSubscription(json);
  return { ok: true };
}
