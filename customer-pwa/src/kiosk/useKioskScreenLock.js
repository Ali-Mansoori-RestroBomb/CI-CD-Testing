import { useEffect } from 'react';

/**
 * Hold a kiosk machine's screen on the kiosk (flags.kioskScreenLock).
 *
 * Browsers only allow full screen from a tap, so it starts on the first tap and, if
 * someone leaves it, comes back on the next one. `pointerup` and not `pointerdown`:
 * a touch only counts as permission to go full screen once the finger lifts.
 * Where the browser offers Keyboard Lock (Chromium over https), Esc needs a long
 * hold instead of a press. A web page cannot stop Home or the app switcher.
 */
const fullscreenElement = () => document.fullscreenElement || document.webkitFullscreenElement || null;

function enterFullscreen() {
  if (fullscreenElement()) return;
  const root = document.documentElement;
  const request = root.requestFullscreen || root.webkitRequestFullscreen;
  if (!request) return; // iPhone Safari and some in-app browsers have none
  try {
    request.call(root)?.catch?.(() => {});
  } catch { /* refused: the next tap tries again */ }
}

function lockKeys() {
  if (!fullscreenElement()) return;
  navigator.keyboard?.lock?.(['Escape', 'F11'])?.catch?.(() => {});
}

export function useKioskScreenLock(enabled) {
  useEffect(() => {
    if (!enabled) return undefined;
    const holdHistory = () => window.history.pushState({ kioskLock: true }, '');
    holdHistory();
    window.addEventListener('popstate', holdHistory);
    window.addEventListener('pointerup', enterFullscreen, true);
    window.addEventListener('keydown', enterFullscreen, true);
    document.addEventListener('fullscreenchange', lockKeys);
    return () => {
      window.removeEventListener('popstate', holdHistory);
      window.removeEventListener('pointerup', enterFullscreen, true);
      window.removeEventListener('keydown', enterFullscreen, true);
      document.removeEventListener('fullscreenchange', lockKeys);
    };
  }, [enabled]);
}

/** Staff entered the right PIN: let go of the screen before leaving the kiosk. */
export function releaseKioskScreen() {
  navigator.keyboard?.unlock?.();
  if (!fullscreenElement()) return;
  const exit = document.exitFullscreen || document.webkitExitFullscreen;
  try {
    exit?.call(document)?.catch?.(() => {});
  } catch { /* the navigation that follows ends full screen anyway */ }
}
