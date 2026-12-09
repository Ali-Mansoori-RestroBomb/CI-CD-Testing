/**
 * Device / PWA environment detection for install and notification prompts.
 */

export function isIOS() {
  if (typeof navigator === 'undefined') return false;
  return (
    /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  );
}

/**
 * Is this an INSTALLED app? Routing and the install prompt ask this: App.jsx picks
 * PWAHomePage over the marketing LandingPage on it, and InstallPrompt hides the iOS
 * hint on it. A browser tab in F11 fullscreen is still a browser tab — it must keep
 * the landing page and the install hint — so this stays narrow. The pull-to-refresh
 * gate asks a different question; see isInstalledDisplay below.
 */
export function isStandalone() {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    window.navigator.standalone === true
  );
}

// Is the browser chrome gone — and with it the refresh button and the browser's own
// pull-to-refresh? That is the only situation where we add our own gesture. Broader
// than isStandalone() on purpose: the immersive modes below have no toolbar either.
// client/src/utils/displayMode.js and fleet-pwa/src/utils/displayMode.js are the same
// function under the same name.
const DISPLAY_QUERIES = [
  '(display-mode: standalone)',
  '(display-mode: fullscreen)',
  '(display-mode: minimal-ui)',
];

export function isInstalledDisplay() {
  if (typeof window === 'undefined') return false;
  // iOS Safari never sets display-mode; this is its only signal.
  if (window.navigator?.standalone === true) return true;
  if (typeof window.matchMedia !== 'function') return false;
  return DISPLAY_QUERIES.some((q) => window.matchMedia(q).matches);
}

/**
 * Display mode is NOT fixed for the session — a window can enter and leave fullscreen
 * while the app runs. Subscribe so listeners are attached and dropped as the answer
 * moves. Reports isInstalledDisplay(), the gesture's question.
 * @returns {() => void} unsubscribe
 */
export function onDisplayModeChange(cb) {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return () => {};
  const mqls = DISPLAY_QUERIES.map((q) => window.matchMedia(q));
  const handler = () => cb(isInstalledDisplay());
  mqls.forEach((m) => m.addEventListener?.('change', handler));
  return () => mqls.forEach((m) => m.removeEventListener?.('change', handler));
}
