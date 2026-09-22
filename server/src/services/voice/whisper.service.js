import { renderLine, hasDeviceFallback } from './lines.js';

/**
 * Speaks one line into one person's ear.
 *
 * The deferral rule exists because the fastest way to lose this product is for
 * Chotu to talk over a captain mid-sentence with a guest — the earpiece comes
 * out and never goes back in. Routine lines wait until they stop speaking; only
 * genuinely urgent ones (order ready, guest waiting) interrupt. Deferred lines
 * queue in order — they are never silently dropped, because a swallowed "table
 * 4 ready" is worse than a late one.
 */
export function createWhisperService({ io, synthesize, now = () => Date.now() }) {
  const speakingUntil = new Map(); // staffId -> epoch ms
  const deferred = new Map();      // staffId -> queued payloads, in order

  function isSpeaking(staffId) {
    return (speakingUntil.get(String(staffId)) || 0) > now();
  }

  /** The person's own mic heard them start talking — hold routine lines for a bit. */
  function markSpeaking(staffId, forMs) {
    speakingUntil.set(String(staffId), now() + forMs);
  }

  async function build(lineId, params) {
    const rendered = renderLine(lineId, params);
    if (rendered.mode === 'device') return { mode: 'device', lineId, params };
    try {
      const audio = await synthesize(rendered.text);
      if (audio) return { mode: 'tts', lineId, text: rendered.text, audio };
    } catch (err) {
      if (!hasDeviceFallback(lineId)) throw err;
    }
    // Live TTS failed or returned nothing: a generic bundled clip beats silence —
    // an unasked question cannot be answered.
    if (hasDeviceFallback(lineId)) return { mode: 'device', lineId, params, text: rendered.text };
    throw new Error(`no audio for ${lineId}`);
  }

  function emit(staffId, payload) {
    io.to(`staff:${staffId}`).emit('voice:whisper', payload);
  }

  async function whisper({ staffId, lineId, params = {}, priority = 'routine', replyWindowSec = null }) {
    const payload = await build(lineId, params);
    // A question: the device listens for the answer without a wake word, for this long.
    if (replyWindowSec > 0) payload.replyWindowSec = replyWindowSec;
    if (priority !== 'urgent' && isSpeaking(staffId)) {
      const key = String(staffId);
      const q = deferred.get(key) || [];
      q.push(payload);
      deferred.set(key, q);
      return { deferred: true };
    }
    emit(staffId, payload);
    return { deferred: false };
  }

  /** Called when the person stops speaking. No-op while they are still going. */
  async function flushDeferred(staffId) {
    const key = String(staffId);
    if (isSpeaking(key)) return 0;
    const q = deferred.get(key) || [];
    deferred.delete(key);
    for (const payload of q) emit(key, payload);
    return q.length;
  }

  return { whisper, flushDeferred, markSpeaking };
}
