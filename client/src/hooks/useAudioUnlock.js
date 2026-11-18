import { useEffect, useState, useCallback } from 'react';
import { unlockRing, isRingBlocked, subscribeRingBlocked } from '../services/ringAlert.js';

const KEY = 'rb_audio_unlocked';

/**
 * Permission to make a sound, and whether we still have it.
 *
 * Autoplay is granted PER <audio> ELEMENT. The previous version played a
 * throwaway `new Audio()` inside the first click, wrote `rb_audio_unlocked=1`
 * and never looked again — while the bell rang on a different element that no
 * gesture had ever touched. So it primed one element, rang another, recorded
 * success, and hid the only button that could have fixed it. La Tinns ran like
 * that with a visibly-arriving order and no sound on any device.
 *
 * Two changes: unlock the element that actually rings, and treat the stored flag
 * as a hint rather than proof — a ring the browser actually refused puts the
 * prompt back.
 */
export default function useAudioUnlock() {
  const [unlocked, setUnlocked] = useState(() => {
    if (isRingBlocked()) return false;
    try { return localStorage.getItem(KEY) === '1'; } catch { return false; }
  });

  const unlock = useCallback(() => {
    // Fire inside the gesture: awaiting first would spend the user activation.
    unlockRing().then((ok) => {
      if (!ok) return;            // no activation — leave the prompt up
      try { localStorage.setItem(KEY, '1'); } catch { /* private mode */ }
      setUnlocked(true);
    });
  }, []);

  // A refused ring is the only reliable proof we do NOT have permission, whatever
  // localStorage says. Put the prompt back when it happens.
  useEffect(() => subscribeRingBlocked((isBlocked) => {
    if (isBlocked) setUnlocked(false);
  }), []);

  // Any first interaction anywhere primes the bell, so most people never see the
  // prompt at all — it is the fallback for a screen nobody has touched yet.
  useEffect(() => {
    if (unlocked) return undefined;
    const handler = () => unlock();
    // `pointerdown` and `keydown` both count as activation and fire earlier than
    // `click`, which never arrives for a drag or a tap that moves slightly.
    window.addEventListener('pointerdown', handler, { once: true });
    window.addEventListener('keydown', handler, { once: true });
    return () => {
      window.removeEventListener('pointerdown', handler);
      window.removeEventListener('keydown', handler);
    };
  }, [unlocked, unlock]);

  return { unlocked, unlock };
}
