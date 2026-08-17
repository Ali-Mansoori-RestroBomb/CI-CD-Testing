/**
 * notificationSounds.js
 *
 * Synthesized tone library for the notification center.
 * Pure module — no React, no emoji, no external dependencies.
 *
 * Public API:
 *   TONES         — tone-step definitions (export for inspection/extension)
 *   playTone(key, { volume })  — play a named tone via Web Audio
 *   isMuted() / setMuted(bool) — localStorage-backed mute toggle
 */

// ---------------------------------------------------------------------------
// Tone definitions
// Each entry is an array of steps: { freq (Hz), durMs, delayMs, type }
// Keys MUST match the server's tone-defaults in notificationDefaults.js.
// ---------------------------------------------------------------------------

export const TONES = {
  /** Two ascending notes — gentle alert for new orders. */
  rising: [
    { freq: 440, durMs: 80, delayMs: 0, type: 'sine' },
    { freq: 660, durMs: 110, delayMs: 95, type: 'sine' },
  ],

  /** Single soft tone — low-priority or background nudge. */
  soft: [
    { freq: 520, durMs: 160, delayMs: 0, type: 'sine' },
  ],

  /** Three quick beeps — requires immediate attention (e.g. KDS ready). */
  triple: [
    { freq: 480, durMs: 60, delayMs: 0,   type: 'square' },
    { freq: 480, durMs: 60, delayMs: 80,  type: 'square' },
    { freq: 480, durMs: 80, delayMs: 160, type: 'square' },
  ],

  /** Three ascending notes — melodic chime for positive events. */
  chime: [
    { freq: 523, durMs: 100, delayMs: 0,   type: 'sine' },
    { freq: 659, durMs: 100, delayMs: 115, type: 'sine' },
    { freq: 784, durMs: 200, delayMs: 230, type: 'sine' },
  ],

  /** Two low notes — subtle ping for background / informational events. */
  lowdouble: [
    { freq: 220, durMs: 130, delayMs: 0,   type: 'sine' },
    { freq: 330, durMs: 130, delayMs: 150, type: 'sine' },
  ],

  /** Two falling notes — signal for cancellations or warnings. */
  descending: [
    { freq: 660, durMs: 100, delayMs: 0,   type: 'sine' },
    { freq: 440, durMs: 140, delayMs: 115, type: 'sine' },
  ],

  // ── Loud tones — for noisy kitchens and counters where the polite chimes
  //    above simply are not heard. Square waves rather than sine: a square wave
  //    is packed with odd harmonics, so it carries far better over extraction
  //    fans and chatter at the same measured volume. Frequencies sit in the
  //    2-3.5kHz band the ear is most sensitive to, which is also why smoke
  //    alarms live there.

  /** Six sharp beeps — hard to miss without being a continuous siren. */
  urgent: [
    { freq: 2300, durMs: 90, delayMs: 0,   type: 'square' },
    { freq: 2900, durMs: 90, delayMs: 120, type: 'square' },
    { freq: 2300, durMs: 90, delayMs: 240, type: 'square' },
    { freq: 2900, durMs: 90, delayMs: 360, type: 'square' },
    { freq: 2300, durMs: 90, delayMs: 480, type: 'square' },
    { freq: 2900, durMs: 140, delayMs: 600, type: 'square' },
  ],

  /** Rising-falling wail, twice. The loudest option — an unattended counter
   *  where a missed order costs a customer. */
  siren: [
    { freq: 1800, durMs: 120, delayMs: 0,   type: 'square' },
    { freq: 2400, durMs: 120, delayMs: 110, type: 'square' },
    { freq: 3000, durMs: 140, delayMs: 220, type: 'square' },
    { freq: 2400, durMs: 120, delayMs: 350, type: 'square' },
    { freq: 1800, durMs: 120, delayMs: 460, type: 'square' },
    { freq: 2400, durMs: 120, delayMs: 570, type: 'square' },
    { freq: 3000, durMs: 200, delayMs: 680, type: 'square' },
    { freq: 3000, durMs: 200, delayMs: 900, type: 'square' },
  ],
};

// ---------------------------------------------------------------------------
// Mute state (localStorage)
// ---------------------------------------------------------------------------

const MUTE_KEY = 'rb_notif_muted';

export function isMuted() {
  try {
    return localStorage.getItem(MUTE_KEY) === 'true';
  } catch (_) {
    return false;
  }
}

export function setMuted(bool) {
  try {
    localStorage.setItem(MUTE_KEY, bool ? 'true' : 'false');
  } catch (_) {}
}

// ---------------------------------------------------------------------------
// Shared lazy AudioContext
// ---------------------------------------------------------------------------

let _ctx = null;

function getCtx() {
  try {
    if (!_ctx || _ctx.state === 'closed') {
      /* global window */
      const Ctor = window.AudioContext || window.webkitAudioContext;
      if (!Ctor) return null;
      _ctx = new Ctor();
    }
    // Browsers suspend an idle or backgrounded AudioContext. Scheduling
    // oscillators onto a suspended context is SILENT and throws nothing, so the
    // "sound off → sound back on" toggle appeared to be one-way: muting worked,
    // unmuting after any quiet period did not (#24).
    if (_ctx.state === 'suspended') _ctx.resume?.();
    return _ctx;
  } catch (_) {
    return null;
  }
}

// ---------------------------------------------------------------------------
// playTone
// ---------------------------------------------------------------------------

/**
 * Play a synthesized tone.
 *
 * @param {string} toneKey - Key from TONES. Unknown keys fall back to 'soft'.
 * @param {{ volume?: number }} [opts]
 * @param {number} [opts.volume=0.7] - Gain in [0, 1].
 */
export function playTone(toneKey, { volume = 0.7 } = {}) {
  try {
    if (isMuted()) return;

    const steps = TONES[toneKey] ?? TONES.soft;
    const ctx = getCtx();
    if (!ctx) return;

    const vol = Math.max(0, Math.min(1, volume));
    const base = ctx.currentTime;

    for (const { freq, durMs, delayMs, type } of steps) {
      const tStart = base + delayMs / 1000;
      const tEnd = tStart + durMs / 1000;

      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.type = type;
      osc.frequency.value = freq;
      osc.connect(gain);
      gain.connect(ctx.destination);

      gain.gain.setValueAtTime(vol, tStart);
      gain.gain.linearRampToValueAtTime(0.001, tEnd);

      osc.start(tStart);
      osc.stop(tEnd);
    }
  } catch (_) {
    // Never propagate — audio is non-critical.
  }
}
