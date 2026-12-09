// On-device speaker embedder for the Sling L2 biometric gate. Loads the e2e speaker encoder
// (waveform → 256-d L2-normalized embedding) in onnxruntime-web — same runtime the wake model
// uses — and compares a spoken clip against enrolled voiceprints locally. No audio leaves the
// device. Any load/mic failure leaves ready:false so the caller falls back to L1-only wake.
import * as ort from 'onnxruntime-web';

const SR = 16000;
ort.env.wasm.wasmPaths = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.27.0/dist/';

/** Cosine similarity. Inputs are unit-norm (encoder L2-normalizes in-graph), so this is the dot. */
export function cosine(a, b) {
  let s = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) s += a[i] * b[i];
  return s;
}

/**
 * Argmax-cosine match against enrolled voiceprints. Returns the best enrollment when its score
 * clears `threshold`, else null — DROP-ON-AMBIGUOUS (a wake that isn't clearly an enrolled voice
 * stays asleep). Each enrollment: { id?, label, staffId?, vector:number[] }.
 */
export function bestMatch(vec, enrollments, threshold) {
  let best = null;
  for (const e of enrollments || []) {
    if (!e?.vector?.length) continue;
    const score = cosine(vec, e.vector);
    if (!best || score > best.score) best = { id: e.id ?? null, label: e.label, staffId: e.staffId ?? null, score };
  }
  return best && best.score >= threshold ? best : null;
}

/**
 * "Is this really the person logged into this phone?" — a 1-to-1 verify.
 *
 * With own-phone/own-login the SESSION already answers WHO this is, so searching
 * every voiceprint in the restaurant (bestMatch, above) only adds false-accept
 * risk. This narrows the question to one person, which is far more accurate at
 * the same threshold.
 *
 * Same-channel prints win because speaker verification fails on channel
 * MISMATCH, not on bandwidth: a print captured on a clean phone mic scores badly
 * against audio arriving over an 8 kHz Bluetooth SCO link, even for the same
 * person. Falls back to any of their prints when none match, since a weaker
 * comparison beats no comparison.
 *
 * No enrollment for this person → ok:true by default. They are NOT blocked from
 * working: the wake word (L1) still applies, and the print is a hardening step
 * rather than a licence to use the system.
 *
 * `requireEnrollment` inverts that, and a solo roadside counter is exactly where
 * it belongs. A one-person shop on a busy street is surrounded by STRANGERS —
 * crowd chatter, passersby, vehicles — so the biometric is not a nicety there,
 * it is the only thing standing between someone else's speech and the till.
 * Unenrolled with the flag set fails closed, which forces enrollment instead of
 * running silently unprotected.
 */
export function verifyOwner(vec, enrollments, { staffId, channel, threshold, requireEnrollment = false }) {
  const mine = (enrollments || []).filter(
    (e) => e?.vector?.length && String(e.staffId) === String(staffId),
  );
  if (!mine.length) {
    return requireEnrollment
      ? { ok: false, score: 0, matchedChannel: null, reason: 'enrollment_required' }
      : { ok: true, score: 1, matchedChannel: null, reason: 'unenrolled' };
  }

  const sameChannel = mine.filter((e) => e.channel === channel);
  const pool = sameChannel.length ? sameChannel : mine;

  let best = null;
  for (const e of pool) {
    const score = cosine(vec, e.vector);
    if (!best || score > best.score) best = { score, matchedChannel: e.channel ?? null };
  }
  const ok = best.score >= threshold;
  return {
    ok,
    score: best.score,
    matchedChannel: best.matchedChannel,
    reason: ok ? 'verified' : 'not_owner',
  };
}

async function defaultCreateSession(modelUrl) {
  return ort.InferenceSession.create(modelUrl, { executionProviders: ['wasm'] });
}

/**
 * createEmbedder({ modelUrl }) → { embed(float32) → Promise<Float32Array(256)>, ready }.
 * ready:false on load failure → the caller must not enforce the biometric gate (fall back to L1).
 */
export async function createEmbedder({ modelUrl, createSession = defaultCreateSession }) {
  let session = null;
  try {
    session = await createSession(modelUrl);
  } catch (e) {
    console.debug('[speaker] encoder load failed → biometric off', e?.message);
    return { embed: async () => null, ready: false };
  }
  async function embed(float32) {
    const input = new ort.Tensor('float32', float32, [1, float32.length]);
    const out = await session.run({ [session.inputNames[0]]: input });
    return out[session.outputNames[0]].data; // Float32Array(256), unit-norm
  }
  return { embed, ready: true, sampleRate: SR };
}
