/* Push handlers, imported into the Workbox-generated service worker
   (vite.config.js → VitePWA workbox.importScripts). Raw SW API, no bundler. */

self.addEventListener('push', (event) => {
  let data = {}
  try { data = event.data ? event.data.json() : {} } catch (e) { data = { title: 'Restrobomb' } }
  const title = data.title || 'Restrobomb'
  const options = {
    body: data.body || '',
    icon: data.icon || '/icon-192.png',
    badge: '/icon-192.png',
    tag: data.tag || undefined,            // same tag → replaces instead of stacking
    renotify: !!data.tag,
    data: { url: data.url || '/' },
  }
  event.waitUntil(self.registration.showNotification(title, options))
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const url = (event.notification.data && event.notification.data.url) || '/'
  event.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    for (const client of all) {
      if ('focus' in client) {
        try { await client.navigate(url) } catch (e) { /* cross-origin / not allowed */ }
        return client.focus()
      }
    }
    return self.clients.openWindow(url)
  })())
})
