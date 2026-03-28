/* global self */
/// <reference lib="webworker" />
import { precacheAndRoute } from 'workbox-precaching';

precacheAndRoute(self.__WB_MANIFEST);

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

function assetUrl(path) {
  return new URL(path, self.registration.scope).href;
}

const pushDataByTag = {};

self.addEventListener('push', (event) => {
  let data = {
    title: 'RestroBomb',
    body: 'New order or update — open the dashboard',
    url: '',
    tag: 'restrobomb-dashboard',
  };
  if (event.data) {
    try {
      const parsed = event.data.json();
      data = { ...data, ...parsed };
    } catch (_) {
      const text = event.data.text();
      if (text) data.body = text;
    }
  }
  const tag = data.tag || 'restrobomb-dashboard';
  const url = typeof data.url === 'string' ? data.url : '';
  data.tag = tag;
  data.url = url;
  pushDataByTag[tag] = data;

  const title = data.title || 'RestroBomb';
  const body = data.body || 'Update';

  event.waitUntil(
    self.registration
      .showNotification(title, {
        body,
        icon: assetUrl('/favicon.svg'),
        badge: assetUrl('/favicon.svg'),
        vibrate: [200, 100, 200],
        tag,
        renotify: true,
        requireInteraction: false,
        timestamp: Date.now(),
        data: { url, tag },
      })
      .catch(() =>
        self.registration.showNotification(title, {
          body,
          tag,
          data: { url, tag },
        })
      )
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const tag = event.notification.tag;
  const fromPersisted = event.notification.data || {};
  const cached = pushDataByTag[tag];
  const data =
    cached && typeof cached === 'object'
      ? cached
      : fromPersisted;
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
