import { useEffect } from 'react';

/**
 * Keep the screen awake while the app is open (counter tablets/POS shouldn't dim
 * or sleep during service). Uses the Screen Wake Lock API and re-acquires the
 * lock whenever the tab becomes visible again (the OS drops it on tab switch /
 * screen off). No-op on browsers without support.
 */
export function useWakeLock() {
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('wakeLock' in navigator)) return undefined;
    let lock = null;
    let cancelled = false;

    const acquire = async () => {
      if (cancelled || document.visibilityState !== 'visible') return;
      try {
        lock = await navigator.wakeLock.request('screen');
        // If the OS releases it, try to re-acquire next time the tab is visible.
        lock.addEventListener?.('release', () => { lock = null; });
      } catch {
        /* permission denied / not visible — ignore, retry on next visibility */
      }
    };

    acquire();
    const onVisibility = () => { if (document.visibilityState === 'visible' && !lock) acquire(); };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisibility);
      try { lock?.release?.(); } catch { /* ignore */ }
    };
  }, []);
}
