/* global self */
/// <reference lib="webworker" />
import { precacheAndRoute } from 'workbox-precaching';

precacheAndRoute(self.__WB_MANIFEST);

const pushDataByTag = {};

self.addEventListener('push', (event) => {
  if (!event.data) return;
  let data = { title: 'RestroBomb', body: '' };
  try {
    data = event.data.json();
  } catch (_) {
    data.body = event.data.text();
  }
  const tag = data.tag || 'restrobomb-push';
  pushDataByTag[tag] = data;
  event.waitUntil(
    self.registration.showNotification(data.title || 'RestroBomb', {
      body: data.body || 'Update',
      icon: '/favicon.svg',
      vibrate: [200, 100, 200, 100, 200],
      tag,
      requireInteraction: data.title?.toLowerCase().includes('ready') || false,
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const tag = event.notification.tag;
  const data = pushDataByTag[tag] || {};
  delete pushDataByTag[tag];
  const origin = self.registration.scope.replace(/\/$/, '');
  const apiBase = `${origin}/api/v1`;
  if (tag) {
    fetch(`${apiBase}/public/push-event`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tag, event: 'clicked' }),
    }).catch(() => {});
  }
  const openUrl = data.url
    ? (data.url.indexOf('http') === 0 ? data.url : origin + (data.url.indexOf('/') === 0 ? data.url : `/${data.url}`))
    : null;
  const payload =
    data.action === 'open_waiter_after_serve' && data.orderNumber && data.restaurantId
      ? { type: 'OPEN_WAITER_AFTER_SERVE', orderNumber: data.orderNumber, restaurantId: data.restaurantId }
      : null;
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      if (payload && clientList.length > 0) {
        for (let i = 0; i < clientList.length; i += 1) {
          if (clientList[i].url.indexOf(origin) === 0) {
            clientList[i].postMessage(payload);
            return clientList[i].focus();
          }
        }
      }
      if (payload && self.clients.openWindow) {
        const waiterUrl = `${origin}?openWaiter=1&orderNumber=${encodeURIComponent(payload.orderNumber)}&restaurantId=${encodeURIComponent(payload.restaurantId)}`;
        return self.clients.openWindow(waiterUrl);
      }
      if (openUrl) {
        for (let j = 0; j < clientList.length; j += 1) {
          if (clientList[j].url === openUrl || clientList[j].url.indexOf(openUrl) === 0) {
            return clientList[j].focus();
          }
        }
        if (self.clients.openWindow) return self.clients.openWindow(openUrl);
      }
      return undefined;
    })
  );
});
