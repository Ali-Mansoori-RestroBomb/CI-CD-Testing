/**
 * useIdleReset — inactivity watchdog for the kiosk.
 *
 * While `enabled`, listens for user activity (pointerdown/keydown/touchstart)
 * on window and (re)starts a `timeoutMs` countdown; if the countdown elapses
 * with no activity, calls `onIdle()` once. Any activity restarts the clock.
 * Tears down the timer + listeners whenever `enabled` flips false or on
 * unmount, and never fires while disabled.
 */
import { useEffect, useRef } from 'react';

const ACTIVITY_EVENTS = ['pointerdown', 'keydown', 'touchstart'];

export function useIdleReset({ enabled, timeoutMs, onIdle }) {
  const onIdleRef = useRef(onIdle);
  onIdleRef.current = onIdle;

  useEffect(() => {
    if (!enabled) return undefined;

    let timerId = null;
    const start = () => {
      if (timerId) clearTimeout(timerId);
      timerId = setTimeout(() => {
        timerId = null;
        onIdleRef.current?.();
      }, timeoutMs);
    };

    ACTIVITY_EVENTS.forEach((evt) => window.addEventListener(evt, start));
    start();

    return () => {
      if (timerId) clearTimeout(timerId);
      ACTIVITY_EVENTS.forEach((evt) => window.removeEventListener(evt, start));
    };
  }, [enabled, timeoutMs]);
}
