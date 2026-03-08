import { registerPushSubscription, registerMarketingPushSubscription } from '@/api.js';

const VAPID_PUBLIC = import.meta.env.VITE_VAPID_PUBLIC_KEY;

const ASKED_KEY_PREFIX = 'tableos-marketing-push-asked-';
const SOFT_DECLINED_KEY_PREFIX = 'push-soft-declined-';
const IOS_FIRST_STANDALONE_KEY = 'tableos-ios-first-standalone';

export function getAskedKey(restaurantId) {
  return `${ASKED_KEY_PREFIX}${restaurantId || ''}`;
}

export function getSoftDeclinedKey(restaurantId) {
  return `${SOFT_DECLINED_KEY_PREFIX}${restaurantId || ''}`;
}

export function getIOSFirstStandaloneKey() {
  return IOS_FIRST_STANDALONE_KEY;
}

/**
 * True if we can show the permission ask (default permission and not permanently asked).
 * Soft-decline does not block: we can re-ask at another context (e.g. next order).
 */
export function canAskAgain(restaurantId) {
  if (typeof Notification === 'undefined') return false;
  if (Notification.permission !== 'default') return false;
  const asked = typeof localStorage !== 'undefined' && localStorage.getItem(getAskedKey(restaurantId));
  return !asked;
}

export function isPermissionDenied() {
  return typeof Notification !== 'undefined' && Notification.permission === 'denied';
}

/**
 * Copy for post-deny recovery banner and "Show me how" steps.
 */
export function getPostDenyRecoveryMessage() {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  if (/iPhone|iPad|iPod|Safari/.test(ua) && !/Chrome|CriOS|FxiOS/.test(ua)) {
    return {
      banner: 'To get order updates: open Settings → Safari → Notifications → Allow for this site.',
      steps: [
        'Open the Settings app on your device.',
        'Scroll and tap Safari.',
        'Tap Notifications and find this website.',
        'Turn on Allow Notifications.',
      ],
    };
  }
  return {
    banner: 'To track your order live: tap the lock icon (or menu) → Notifications → Allow.',
    steps: [
      'Tap the lock or info icon in the address bar.',
      'Find Site settings or Permissions.',
      'Set Notifications to Allow.',
      'Refresh the page if needed.',
    ],
  };
}

/**
 * Request permission, then subscribe and return subscription JSON or null.
 * Used by pre-permission modal "Yes, notify me" and OrderConfirmation CTA.
 */
export function requestPermissionAndSubscribe() {
  if (!VAPID_PUBLIC || typeof Notification === 'undefined' || !navigator.serviceWorker) {
    return Promise.resolve(null);
  }
  return Notification.requestPermission().then((p) => {
    if (p !== 'granted') return null;
    return getPushSubscription();
  });
}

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
