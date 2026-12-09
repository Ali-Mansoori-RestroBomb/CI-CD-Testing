// Service-worker registration WITH auto-update-and-reload.
//
// Why this file exists: the SW is built with `registerType: 'autoUpdate'`, but
// until now the app never imported `virtual:pwa-register`, so vite-plugin-pwa
// injected the bare register-only script (`navigator.serviceWorker.register`)
// with NO reload logic. Result: a new deploy skipWaiting()s + clientsClaim()s,
// but an already-open / bookmarked tab keeps running the OLD precached bundle
// until the user does a true hard refresh — worst on Safari, which restores
// tabs without really reloading. That made shipped fixes invisible.
//
// Importing and calling `registerSW` here activates workbox-window's autoUpdate
// path, which reloads the page once the new SW takes control. We also poll
// `registration.update()` hourly so a tab left open for days notices a deploy
// on its own. Isolated in its own module so it never gets pulled into a
// component test (the `virtual:pwa-register` module only resolves under Vite).
import { registerSW } from 'virtual:pwa-register'

const UPDATE_CHECK_MS = 60 * 60 * 1000 // hourly
console.log(1);

export function registerPWA() {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return
  registerSW({
    immediate: true,
    onRegisteredSW(_swUrl, registration) {
      if (!registration) return
      // Long-lived/bookmarked tabs: re-check for a new build periodically so the
      // autoUpdate reload fires without the user hard-refreshing.
      setInterval(() => {
        registration.update().catch(() => {})
      }, UPDATE_CHECK_MS)
    },
  })
}
