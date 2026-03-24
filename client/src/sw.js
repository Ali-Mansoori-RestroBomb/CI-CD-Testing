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
  const tag = data.tag || 'restrobomb-dashboard';
  pushDataByTag[tag] = data;
  event.waitUntil(
    self.registration.showNotification(data.title || 'RestroBomb', {
      body: data.body || 'Update',
      icon: '/favicon.svg',
      vibrate: [200, 100, 200],
      tag,
      requireInteraction: false,
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const tag = event.notification.tag;
  const data = pushDataByTag[tag] || {};
  delete pushDataByTag[tag];
  const origin = self.registration.scope.replace(/\/$/, '');
  const openUrl = data.url
    ? (data.url.indexOf('http') === 0 ? data.url : origin + (data.url.indexOf('/') === 0 ? data.url : `/${data.url}`))
    : `${origin}/orders`;

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (let j = 0; j < clientList.length; j += 1) {
        const u = clientList[j].url;
        if (u === openUrl || u.indexOf(openUrl) === 0 || (openUrl.startsWith(origin) && u.indexOf(origin) === 0)) {
          return clientList[j].focus();
        }
      }
      if (self.clients.openWindow) return self.clients.openWindow(openUrl);
      return undefined;
    })
  );
});
