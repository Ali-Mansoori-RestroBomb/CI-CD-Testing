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
