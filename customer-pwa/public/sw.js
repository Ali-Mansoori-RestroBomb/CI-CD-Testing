/* Minimal service worker for PWA installability and Web Push */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', () => {});

self.addEventListener('push', (event) => {
  if (!event.data) return;
  let data = { title: 'TableOS', body: '' };
  try {
    data = event.data.json();
  } catch (_) {
    data.body = event.data.text();
  }
  event.waitUntil(
    self.registration.showNotification(data.title || 'TableOS', {
      body: data.body || 'Update',
      icon: '/favicon.svg',
    })
  );
});
