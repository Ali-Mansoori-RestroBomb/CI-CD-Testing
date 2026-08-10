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

const DISPLAY_QUERIES = [
  '(display-mode: standalone)',
  '(display-mode: fullscreen)',
  '(display-mode: minimal-ui)',
];

export function isStandalone() {
  if (typeof window === 'undefined') return false;
  if (window.navigator?.standalone === true) return true;
  if (typeof window.matchMedia !== 'function') return false;
  return DISPLAY_QUERIES.some((q) => window.matchMedia(q).matches);
}

/** @returns {() => void} unsubscribe */
export function onDisplayModeChange(cb) {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return () => {};
  const mqls = DISPLAY_QUERIES.map((q) => window.matchMedia(q));
  const handler = () => cb(isStandalone());
  mqls.forEach((m) => m.addEventListener?.('change', handler));
  return () => mqls.forEach((m) => m.removeEventListener?.('change', handler));
}
