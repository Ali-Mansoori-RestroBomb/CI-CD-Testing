// On-device wake engine ("Suno Chotu"). Mic → 16 kHz PCM windows → ONNX model →
// smoothed prob → threshold (with refractory debounce) → onWake(). Runs entirely on the
// device CPU via onnxruntime-web (WASM) — no network, no server. Any load/mic failure
// leaves ready:false so useSlingPosVoice falls back to today's behavior.
//
// FRONT-END NOTE (finalized in Task 7): the feature front-end is chosen at model-export
// time. Default here feeds raw PCM windows, which is correct when the exported model bundles
// its mel/embedding front-end as ONNX ops (the openWakeWord path). If Task 6 instead exports
// a classifier that expects log-mel, replace `pushFrame` with a log-mel that matches
// tools/wakeword/config.yaml (n_fft/hop/n_mels/window_ms) exactly.
import * as ort from 'onnxruntime-web';

const SR = 16000;
const FRAME = 1280;      // ~80 ms hop at 16 kHz (ScriptProcessor buffer)
const WINDOW = SR;       // 1 s model window (matches config.yaml window_ms: 1000)

// Pin the ORT wasm assets to the CDN at the installed version (same approach the VAD uses),
// so Vite doesn't need to serve them from node_modules.
ort.env.wasm.wasmPaths = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.27.0/dist/';

async function defaultGetMic() {
  return navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, sampleRate: SR, echoCancellation: true, noiseSuppression: true },
  });
}
async function defaultCreateSession(modelUrl) {
  return ort.InferenceSession.create(modelUrl, { executionProviders: ['wasm'] });
}

// Rolling PCM window: append incoming frames, emit the latest WINDOW samples once full.
function createWindowState() {
  return { buf: new Float32Array(WINDOW), filled: 0 };
}
function pushFrame(state, pcm) {
  const n = pcm.length;
  if (n >= WINDOW) {
    state.buf.set(pcm.subarray(n - WINDOW));
    state.filled = WINDOW;
  } else {
    state.buf.copyWithin(0, n);            // shift left by n
    state.buf.set(pcm, WINDOW - n);        // append newest at the end
    state.filled = Math.min(WINDOW, state.filled + n);
  }
  return state.filled >= WINDOW ? state.buf : null;
}

export async function createWakeEngine({
  modelUrl, threshold = 0.5, onWake,
  createSession = defaultCreateSession, getMic = defaultGetMic,
}) {
  let session = null; let stream = null; let ctx = null; let node = null; let source = null;
  let ready = false; let lastFire = 0; let smooth = 0;
  try {
    session = await createSession(modelUrl);
    ready = true;
  } catch (e) {
    console.debug('[wake] model load failed → fallback', e?.message);
    return { start: () => {}, stop: () => {}, ready: false };
  }

  async function infer(window) {
    const input = new ort.Tensor('float32', window, [1, window.length]);
    const out = await session.run({ [session.inputNames[0]]: input });
    return out[session.outputNames[0]].data[0]; // P(wake) in [0,1]
  }

  function start() {
    if (!ready || ctx) return;
    getMic().then((s) => {
      stream = s;
      ctx = new AudioContext({ sampleRate: SR });
      source = ctx.createMediaStreamSource(stream);
      node = ctx.createScriptProcessor(FRAME, 1, 1);
      const win = createWindowState();
      let inFlight = false;
      node.onaudioprocess = (ev) => {
        const full = pushFrame(win, ev.inputBuffer.getChannelData(0));
        if (!full || inFlight) return;
        inFlight = true;
        infer(full).then((p) => {
          smooth = 0.6 * smooth + 0.4 * p;   // EMA to cut single-frame spikes
          const now = (ctx?.currentTime || 0) * 1000;
          if (smooth >= threshold && now - lastFire > 1500) { lastFire = now; smooth = 0; onWake?.(); }
        }).catch(() => {}).finally(() => { inFlight = false; });
      };
      source.connect(node);
      node.connect(ctx.destination);
    }).catch((e) => { console.debug('[wake] mic failed → fallback', e?.message); ready = false; });
  }

  function stop() {
    try { node && (node.onaudioprocess = null); } catch { /* noop */ }
    try { source?.disconnect(); } catch { /* noop */ }
    try { node?.disconnect(); } catch { /* noop */ }
    try { ctx?.close(); } catch { /* noop */ }
    stream?.getTracks?.().forEach((t) => t.stop());
    node = null; source = null; ctx = null; stream = null;
  }

  return { start, stop, get ready() { return ready; } };
}

// Convenience: turn a resolveWakeConfig() result into the injectable factory the hook wants,
// or undefined when unarmed (→ hook uses its default no-op → fallback).
export function wakeEngineFor(cfg) {
  if (!cfg?.armed) return undefined;
  return (opts) => createWakeEngine({ ...opts, modelUrl: cfg.modelUrl, threshold: cfg.threshold });
}
