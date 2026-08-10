// Is this window an installed app rather than a browser tab?
//
// Installing removes the toolbar, and with it the refresh button and the browser's
// own pull-to-refresh. That is the only situation where we add our own gesture — in
// a normal tab Chrome and Safari already provide it, and two would read as broken.
const QUERIES = [
  '(display-mode: standalone)',
  '(display-mode: fullscreen)', // FullScreenPos enters this at runtime
  '(display-mode: minimal-ui)',
];

export function isInstalledDisplay() {
  if (typeof window === 'undefined') return false;
  // iOS Safari never sets display-mode; this is its only signal.
  if (window.navigator?.standalone === true) return true;
  if (typeof window.matchMedia !== 'function') return false;
  return QUERIES.some((q) => window.matchMedia(q).matches);
}

/**
 * Display mode is NOT fixed for the session — the POS calls enterFullscreen() after
 * mount and exitFullscreen() on the way out. Subscribe so listeners are attached and
 * dropped as the answer moves.
 * @returns {() => void} unsubscribe
 */
export function onDisplayModeChange(cb) {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return () => {};
  const mqls = QUERIES.map((q) => window.matchMedia(q));
  const handler = () => cb(isInstalledDisplay());
  mqls.forEach((m) => m.addEventListener?.('change', handler));
  return () => mqls.forEach((m) => m.removeEventListener?.('change', handler));
}
