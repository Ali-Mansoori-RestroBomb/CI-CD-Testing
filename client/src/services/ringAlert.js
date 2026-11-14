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
    // play() rejects when the tab has never been interacted with. Swallowed: a
    // silent failure here must not break the notification itself, which is still
    // shown on screen.
    const p = el.play();
    if (p && typeof p.catch === 'function') p.catch(() => {});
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
