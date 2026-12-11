import { useEffect, useState, useCallback, useRef } from 'react';
import { unlockRing, isRingBlocked, subscribeRingBlocked } from '../services/ringAlert.js';

const KEY = 'rb_audio_unlocked';

/**
 * Which events count as a user gesture is NOT the same across browsers, and
 * getting it wrong is silent.
 *
 * WebKit documents its list as touchend / click / doubleclick / keydown —
 * `pointerdown` and `touchstart` are NOT on it, so priming audio from those
 * alone leaves a POS touchscreen or iPad exactly as mute as before while looking
 * handled. Chrome is more generous and accepts pointerdown.
 *
 * So: listen to all of them and stop at the first that actually works. Priming is
 * a muted play/pause, inaudible and cheap, and `unlockRing()` reports whether it
 * took — which is what lets us keep trying rather than assume the first event won.
 */
const GESTURES = ['pointerdown', 'touchend', 'click', 'keydown'];

/**
 * Permission to make a sound, and whether we still have it.
 *
 * Autoplay is granted PER <audio> ELEMENT. The previous version played a
 * throwaway `new Audio()` inside the first click, wrote `rb_audio_unlocked=1`
 * and never looked again — while the bell rang on a different element no gesture
 * had touched. It primed one element, rang another, recorded success, and hid
 * the only button that could have fixed it. La Tinns ran that way with a visibly
 * arriving order and silence on every device.
 */
export default function useAudioUnlock() {
  const [unlocked, setUnlocked] = useState(() => {
    if (isRingBlocked()) return false;
    try { return localStorage.getItem(KEY) === '1'; } catch { return false; }
  });
  // Guards against a burst of gestures starting several primes at once.
  const priming = useRef(false);

  const unlock = useCallback(() => {
    if (priming.current) return;
    priming.current = true;
    // Fire inside the gesture — awaiting anything first spends the activation.
    unlockRing().then((ok) => {
      priming.current = false;
      if (!ok) return;                  // that event did not count; keep listening
      try { localStorage.setItem(KEY, '1'); } catch { /* private mode */ }
      setUnlocked(true);
    }).catch(() => { priming.current = false; });
  }, []);

  // A refused ring is the only reliable proof we do NOT have permission, whatever
  // localStorage says. Put the prompt back when it happens.
  useEffect(() => subscribeRingBlocked((isBlocked) => {
    if (isBlocked) setUnlocked(false);
  }), []);

  // Any real interaction primes the bell, so most people never see the prompt —
  // it is the fallback for a screen nobody has touched yet. Deliberately NOT
  // `{ once: true }`: on WebKit a pointerdown can fire and grant nothing, and a
  // one-shot listener would have spent itself on the event that did not count.
  useEffect(() => {
    if (unlocked) return undefined;
    const handler = () => unlock();
    for (const type of GESTURES) window.addEventListener(type, handler, { passive: true });
    return () => {
      for (const type of GESTURES) window.removeEventListener(type, handler);
    };
  }, [unlocked, unlock]);

  return { unlocked, unlock };
}
