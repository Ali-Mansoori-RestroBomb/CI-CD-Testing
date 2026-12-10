/// <reference lib="webworker" />
import { precacheAndRoute, createHandlerBoundToURL } from 'workbox-precaching';
import { registerRoute, NavigationRoute } from 'workbox-routing';
import { CacheFirst } from 'workbox-strategies';
import { ExpirationPlugin } from 'workbox-expiration';
precacheAndRoute(self.__WB_MANIFEST);

// Lazily-loaded bundles that vite.config.js deliberately keeps out of the precache
// (PDF, canvas, charts, menu editor, settings) are cached the first time a screen
// actually pulls one. So a till that only takes orders never downloads them, while a
// device that has opened those screens still works offline afterwards.
// Clean this comment (For CI/CD) 12
// CacheFirst is safe here because the filenames are content-hashed — a given URL's
// bytes never change, and a new build produces new URLs.
registerRoute(
  ({ request, url }) =>
    url.origin === self.location.origin &&
    url.pathname.includes('/assets/') &&
    (request.destination === 'script' || request.destination === 'style'),
  new CacheFirst({
    cacheName: 'rb-lazy-assets',
    plugins: [
      new ExpirationPlugin({
        maxEntries: 60,
        maxAgeSeconds: 30 * 24 * 60 * 60,
        purgeOnQuotaError: true, // a full disk must never break the POS
      }),
    ],
  })
);

// SPA offline: serve the cached app shell for any navigation so a deep-link reload
// (e.g. /qsr-pos) works with no network. API calls are fetches, not navigations, so
// they're unaffected; the axios layer + IndexedDB handle offline data.
registerRoute(new NavigationRoute(createHandlerBoundToURL('index.html'), {
  denylist: [/^\/api\//],
}));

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
      // Prefer an exact URL match first, then any same-origin dashboard tab.
      // When reusing an existing tab, navigate it to the deep-link URL so the
      // focus param is applied even if the tab is already on /orders.
      let fallbackClient = null;
      for (let j = 0; j < clientList.length; j += 1) {
        const u = clientList[j].url;
        if (u === openUrl || u.indexOf(openUrl) === 0) {
          return clientList[j].focus();
        }
        if (!fallbackClient && openUrl.startsWith(origin) && u.indexOf(origin) === 0) {
          fallbackClient = clientList[j];
        }
      }
      if (fallbackClient) {
        return fallbackClient.navigate(openUrl).then((c) => c && c.focus());
      }
      if (self.clients.openWindow) return self.clients.openWindow(openUrl);
      return undefined;
    })
  );
});
