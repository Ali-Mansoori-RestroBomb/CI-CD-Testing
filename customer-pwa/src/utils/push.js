import { registerPushSubscription, registerMarketingPushSubscription } from '@/api.js';

const VAPID_PUBLIC = import.meta.env.VITE_VAPID_PUBLIC_KEY;

export function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = atob(base64);
  const output = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; i++) output[i] = rawData.charCodeAt(i);
  return output;
}

/**
 * Register for push notifications and send subscription to server for the given order.
 * No-op if VAPID not set, Notification unavailable, or permission denied.
 */
export function tryRegisterPushForOrder(orderId) {
  if (!orderId || !VAPID_PUBLIC || typeof Notification === 'undefined' || !navigator.serviceWorker) return;
  const doRegister = () => {
    if (Notification.permission === 'denied') return;
    if (Notification.permission === 'default') {
      Notification.requestPermission().then((p) => {
        if (p !== 'granted') return;
        subscribeAndSend(orderId);
      });
    } else {
      subscribeAndSend(orderId);
    }
  };
  function subscribeAndSend(oid) {
    navigator.serviceWorker.ready
      .then((reg) =>
        reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC),
        })
      )
      .then((sub) => {
        const json = sub.toJSON ? sub.toJSON() : null;
        if (!json?.endpoint || !json?.keys?.p256dh || !json?.keys?.auth) return;
        return registerPushSubscription(oid, json);
      })
      .catch(() => {});
  }
  doRegister();
}

/**
 * Subscribe for push and return subscription JSON, or null if unavailable.
 */
export function getPushSubscription() {
  if (!VAPID_PUBLIC || typeof Notification === 'undefined' || !navigator.serviceWorker) return Promise.resolve(null);
  return navigator.serviceWorker.ready
    .then((reg) =>
      reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC),
      })
    )
    .then((sub) => {
      const json = sub.toJSON ? sub.toJSON() : null;
      if (!json?.endpoint || !json?.keys?.p256dh || !json?.keys?.auth) return null;
      return json;
    })
    .catch(() => null);
}

/**
 * Register this device for marketing push for a restaurant. No-op if VAPID not set or permission not granted.
 */
export function tryRegisterMarketingPush(restaurantId) {
  if (!restaurantId || !VAPID_PUBLIC || typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
  getPushSubscription().then((json) => {
    if (!json) return;
    registerMarketingPushSubscription(restaurantId, json).catch(() => {});
  });
}
