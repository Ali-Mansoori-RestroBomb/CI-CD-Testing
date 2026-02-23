/* Minimal service worker for PWA installability and Web Push */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', () => {});

var pushDataByTag = {};

self.addEventListener('push', (event) => {
  if (!event.data) return;
  let data = { title: 'TableOS', body: '' };
  try {
    data = event.data.json();
  } catch (_) {
    data.body = event.data.text();
  }
  var tag = data.tag || 'tableos-push';
  pushDataByTag[tag] = data;
  event.waitUntil(
    self.registration.showNotification(data.title || 'TableOS', {
      body: data.body || 'Update',
      icon: '/favicon.svg',
      vibrate: [200, 100, 200, 100, 200],
      tag: tag,
      requireInteraction: data.title?.toLowerCase().includes('ready') || false,
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  var tag = event.notification.tag;
  var data = pushDataByTag[tag] || {};
  delete pushDataByTag[tag];
  var payload = data.action === 'open_waiter_after_serve' && data.orderNumber && data.restaurantId
    ? { type: 'OPEN_WAITER_AFTER_SERVE', orderNumber: data.orderNumber, restaurantId: data.restaurantId }
    : null;
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (clientList) {
      var origin = self.registration.scope.replace(/\/$/, '');
      if (payload && clientList.length > 0) {
        for (var i = 0; i < clientList.length; i++) {
          if (clientList[i].url.indexOf(origin) === 0) {
            clientList[i].postMessage(payload);
            return clientList[i].focus();
          }
        }
      }
      if (payload && self.clients.openWindow) {
        var url = origin + '?openWaiter=1&orderNumber=' + encodeURIComponent(payload.orderNumber) + '&restaurantId=' + encodeURIComponent(payload.restaurantId);
        return self.clients.openWindow(url);
      }
    })
  );
});
