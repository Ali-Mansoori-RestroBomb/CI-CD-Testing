/**
 * A bell that keeps ringing until someone answers it.
 *
 * The ordinary notification tone is one short sound (notificationSounds.js). That
 * is right for most things and wrong for a customer order placed in the app: at a
 * busy counter nobody hears a half-second chime, and the order sits unmade. La
 * Tinns asked for "the Swiggy bell" on 2026-11-13 — meaning it rings until a
 * person deals with it, not once.
 *
 * Deliberately NOT part of notificationSounds.js: that module synthesises short
 * tones and has no notion of something continuing. Mixing "play once" and "keep
 * going until told to stop" into one API is how a tone ends up stuck on.
 *
 * Only ever one ring at a time. A second order while the first is still ringing
 * restarts the same bell rather than layering a second one — two bells out of
 * phase sound like a fault, and stopping them becomes a race.
 */

/** Where the bell lives. Shared with the aggregator ring, which rings for the same reason. */
const RING_SRC = '/sounds/aggregator-ring.mp3';

/**
 * A ring that never stops is worse than one that stops early: it trains staff to
 * mute the device, and then nothing is heard all day. After this long it gives
 * up on its own — the notification is still on screen, unread and visible.
 */
const DEFAULT_MAX_MS = 60_000;

let audio = null;
let stopTimer = null;
/** Which notification the current ring belongs to, so a later stop can be precise. */
let ringingFor = null;
/**
 * What the ring is ABOUT — the notification's refId, i.e. the order.
 *
 * The bell exists so staff accept or reject a customer's order. Answering it IS
 * accepting or rejecting; a captain who has just tapped Accept must not have to
 * hunt for the notification to make the noise stop. Keyed by the order rather
 * than by "whatever is ringing" so that accepting one order leaves a second,
 * newer order still ringing for attention.
 */
let ringingRef = null;

/**
 * Whether the browser refused to play the bell.
 *
 * Autoplay permission is granted PER ELEMENT, not per page: an <audio> element
 * that was never played inside a user gesture gets `play()` rejected with
 * NotAllowedError, however much the person has clicked elsewhere. This used to be
 * swallowed — `p.catch(() => {})` — so a dashboard whose bell could not sound
 * looked identical to one that was simply quiet. La Tinns ran that way for days
 * (2026-11-17), with the order banner on screen and nothing audible, on Chrome
 * desktop as well as iPad.
 *
 * Now it is state the UI can see, so the "Enable sound" prompt can come back.
 */
let blocked = false;
const blockedListeners = new Set();

function setBlocked(value) {
  if (blocked === value) return;
  blocked = value;
  for (const fn of blockedListeners) {
    try { fn(value); } catch { /* a bad listener must not stop the others */ }
  }
}

/** Whether the last attempt to ring was refused by the browser. */
export function isRingBlocked() {
  return blocked;
}

/** Subscribe to blocked-state changes. Returns an unsubscribe function. */
export function subscribeRingBlocked(fn) {
  blockedListeners.add(fn);
  return () => blockedListeners.delete(fn);
}

/**
 * Prime the bell's OWN element so a later socket-driven ring is allowed.
 *
 * MUST be called from inside a user gesture (click/tap/keydown). Playing muted
 * and immediately stopping is what marks this element as user-activated; the
 * person hears nothing.
 *
 * The bug this exists to fix: the previous unlock played a throwaway
 * `new Audio()` and recorded "unlocked" forever, while the bell rang on a
 * different element that had never been activated. Primed one, rang the other.
 *
 * @returns {Promise<boolean>} whether the element is now unlocked
 */
export async function unlockRing({ src = RING_SRC } = {}) {
  try {
    const el = ensureAudio(src);
    const prevVolume = el.volume;
    const prevMuted = el.muted;
    // NOT muted. A muted play() is permitted WITHOUT user activation in every
    // major browser, so priming muted would resolve happily while unmuted
    // playback stayed blocked — reporting success for the exact failure this
    // function exists to detect, and worse than the bug it replaced, because it
    // would then stop listening for a gesture that does count.
    //
    // Near-zero volume instead: inaudible to a person, still "audible" to the
    // autoplay policy, so resolving is real proof that the bell may sound.
    el.muted = false;
    el.volume = 0.0001;
    await el.play();
    el.pause();
    el.currentTime = 0;
    el.volume = prevVolume;
    el.muted = prevMuted;
    setBlocked(false);
    return true;
  } catch {
    // Called outside a gesture, or no audio device. Leave `blocked` alone: only a
    // real ring attempt should claim the bell is broken.
    return false;
  }
}

function ensureAudio(src) {
  if (!audio) {
    audio = new Audio(src);
    audio.loop = true;
  } else if (audio.src && !audio.src.endsWith(src)) {
    audio.src = src;
  }
  return audio;
}

/**
 * Start ringing, or restart if already ringing.
 *
 * @param {{ id?: string, ref?: string, src?: string, maxMs?: number, volume?: number }} [opts]
 *   id  — the notification this ring belongs to; pass the same id to stopRing to
 *         avoid a stale stop silencing a newer order's bell.
 *   ref — what it is about (the order id), for stopRingForRef.
 * @returns {boolean} whether playback was started (a browser may refuse audio
 *   until the page has been interacted with — see useAudioUnlock).
 */
export function startRing({ id = null, ref = null, src = RING_SRC, maxMs = DEFAULT_MAX_MS, volume = 1 } = {}) {
  try {
    const el = ensureAudio(src);
    el.volume = Math.min(1, Math.max(0, Number(volume) || 1));
    el.currentTime = 0;
    ringingFor = id;
    ringingRef = ref == null ? null : String(ref);
    // play() rejects when THIS element has never been played inside a user
    // gesture. Still never thrown — the notification itself must survive a dead
    // speaker — but no longer swallowed either: it is recorded so the UI can ask
    // for a tap instead of the bell failing in silence.
    const p = el.play();
    if (p && typeof p.then === 'function') {
      p.then(() => setBlocked(false)).catch((err) => {
        if (err?.name === 'NotAllowedError') setBlocked(true);
      });
    }
    clearTimeout(stopTimer);
    stopTimer = setTimeout(() => stopRing(), maxMs);
    return true;
  } catch {
    return false;
  }
}

/**
 * Stop the bell.
 *
 * @param {{ id?: string }} [opts] — when given, only stops a ring started for
 *   that same id. Marking an OLD order read must not silence the bell for one
 *   that arrived a second ago.
 */
export function stopRing({ id } = {}) {
  if (id != null && ringingFor != null && String(id) !== String(ringingFor)) return;
  clearTimeout(stopTimer);
  stopTimer = null;
  ringingFor = null;
  ringingRef = null;
  if (!audio) return;
  try {
    audio.pause();
    audio.currentTime = 0;
  } catch { /* a detached element can throw on pause — nothing to do */ }
}

/** Whether the bell is ringing right now. Exported for tests and for UI state. */
export function isRinging() {
  return !!audio && !audio.paused;
}

/** The notification the current ring belongs to, or null. */
export function ringingNotificationId() {
  return ringingFor;
}

/**
 * Stop the bell that is ringing ABOUT this thing — an order that has just been
 * accepted or rejected.
 *
 * A no-op when the current ring is about something else, which is the point:
 * dealing with one order must not silence a bell still asking about another.
 *
 * @param {string} refId  the order id
 * @returns {boolean} whether a ring was stopped
 */
export function stopRingForRef(refId) {
  if (refId == null || ringingRef == null) return false;
  if (String(refId) !== ringingRef) return false;
  stopRing();
  return true;
}
