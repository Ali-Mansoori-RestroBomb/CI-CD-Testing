/**
 * Tiny Fullscreen API helper — feature-detecting via optional-chaining.
 * No vendor prefixes; no-op silently if the API is absent (e.g. insecure iframe).
 */

/** Enter browser fullscreen. Returns the requestFullscreen Promise (or a resolved one if unsupported). */
export function enterFullscreen() {
  const p = document.documentElement.requestFullscreen?.();
  return p instanceof Promise ? p.catch(() => {}) : Promise.resolve();
}

/** Exit browser fullscreen only when currently in fullscreen mode. No-op otherwise. */
export function exitFullscreen() {
  if (document.fullscreenElement) {
    document.exitFullscreen?.();
  }
}

/** Returns true when the browser is currently in fullscreen mode. */
export function isFullscreen() {
  return !!document.fullscreenElement;
}

/**
 * Subscribe to fullscreen state changes (handles Esc key, external toggles, etc.).
 * @param {() => void} cb  — called whenever the fullscreen state changes
 * @returns {() => void}   — call to unsubscribe
 */
export function onFullscreenChange(cb) {
  document.addEventListener('fullscreenchange', cb);
  return () => document.removeEventListener('fullscreenchange', cb);
}
