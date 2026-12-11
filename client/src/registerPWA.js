// Service-worker registration WITH periodic update checks.
//
// The dashboard is a PWA (vite-plugin-pwa, registerType: 'autoUpdate') and
// main.jsx already imports `virtual:pwa-register`, so a NEW tab gets the
// auto-reload path. What was missing is the long-lived-tab case: a POS laptop
// tab left open for days never re-checks the SW, so it keeps running the old
// precached bundle across deploys (worst on Safari, which restores tabs
// without really reloading). Same bug class we fixed on the Finder PWA.
//
// Isolated in its own module so `virtual:pwa-register` (Vite-only) never gets
// pulled into a component test.
import { registerSW } from 'virtual:pwa-register';

const UPDATE_CHECK_MS = 60 * 60 * 1000; // hourly

export function registerPWA() {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  registerSW({
    immediate: true,
    onRegisteredSW(_swUrl, registration) {
      if (!registration) return;
      // Long-lived/bookmarked tabs: re-check for a new build periodically so
      // the autoUpdate reload fires without the user hard-refreshing.
      setInterval(() => {
        registration.update().catch(() => {});
      }, UPDATE_CHECK_MS);
    },
  });
}
