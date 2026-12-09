/**
 * Owner/dashboard push subscription for new-order notifications.
 * Uses VAPID key from VITE_VAPID_PUBLIC_KEY (same as server VAPID_PUBLIC_KEY).
 */

export const OWNER_PUSH_DEVICE_OK_KEY = 'rb-dashboard-push-device-ok';

const VAPID_PUBLIC = import.meta.env.VITE_VAPID_PUBLIC_KEY;

function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

/**
 * Create or reuse a PushSubscription and return JSON for the server.
 * @returns {Promise<{ ok: true, subscription: object } | { ok: false, error: string }>}
 */
export async function createPushSubscriptionJson() {
  if (!VAPID_PUBLIC || typeof Notification === 'undefined' || !navigator.serviceWorker) {
    return { ok: false, error: 'Push notifications not available' };
  }
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') {
    return { ok: false, error: 'Permission denied' };
  }
  const registration = await navigator.serviceWorker.ready;
  const existing = await registration.pushManager.getSubscription();
  let subscription = existing;
  if (!subscription) {
    subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC),
    });
  }
  if (!subscription) {
    return { ok: false, error: 'Failed to create subscription' };
  }
  const subJson = subscription.toJSON
    ? subscription.toJSON()
    : {
        endpoint: subscription.endpoint,
        keys: {
          p256dh: subscription.getKey
            ? btoa(String.fromCharCode.apply(null, new Uint8Array(subscription.getKey('p256dh'))))
            : subscription.keys?.p256dh,
          auth: subscription.getKey
            ? btoa(String.fromCharCode.apply(null, new Uint8Array(subscription.getKey('auth'))))
            : subscription.keys?.auth,
        },
      };
  const keys = subJson.keys || {};
  if (!keys.p256dh || !keys.auth) {
    return { ok: false, error: 'Invalid subscription keys' };
  }
  return { ok: true, subscription: subJson };
}

/**
 * Subscribe for new-order push notifications (owner /me endpoint).
 * @returns {Promise<{ ok: boolean, error?: string }>}
 */
export async function subscribeForNewOrderNotifications(apiPost) {
  const created = await createPushSubscriptionJson();
  if (!created.ok) return created;
  await apiPost('/restaurants/me/push-subscription', { subscription: created.subscription });
  return { ok: true };
}

/**
 * Subscribe for dashboard push: owner uses /me; staff uses /staff/push-subscribe with role on server.
 * @param {import('axios').AxiosInstance} axiosInstance
 * @param {{ role?: string, restaurantId?: string } | null} user
 */
export async function subscribeDashboardPush(axiosInstance, user) {
  const created = await createPushSubscriptionJson();
  if (!created.ok) return created;
  const subJson = created.subscription;
  if (user?.role === 'owner') {
    await axiosInstance.post('/restaurants/me/push-subscription', { subscription: subJson });
  } else if (user?.restaurantId) {
    await axiosInstance.post(`/restaurants/${user.restaurantId}/staff/push-subscribe`, { subscription: subJson });
  } else {
    return { ok: false, error: 'Missing restaurant context' };
  }
  return { ok: true };
}

export function isPushSupported() {
  return !!(VAPID_PUBLIC && typeof Notification !== 'undefined' && navigator.serviceWorker);
}

export function getNotificationPermission() {
  return typeof Notification !== 'undefined' ? Notification.permission : 'denied';
}
