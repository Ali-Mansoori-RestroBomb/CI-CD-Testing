# On-Device Wake Word "Suno Chotu" — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship a locally-run "Suno Chotu" wake word so Sling POS voice only sends audio to STT after the phrase is heard on-device — making hands-free always-on affordable and private — with a total fallback to today's behavior when no model is provisioned.

**Architecture:** Two halves. **Client gating machinery** (Phase B, tasks 1–4) is engine-agnostic, fully unit-tested with an injected fake wake engine, and merges dark (fallback = unchanged behavior until a model + flag exist). **Offline training pipeline** (Phase A, tasks 5–6) trains a tiny model on synthetic "Suno Chotu" audio via the openWakeWord recipe, gated on held-out false-accept/false-reject metrics, and exports ONNX. **Integration + live** (task 7) drops the model in and verifies on Sip & Kush.

**Tech Stack:** Client — React, `onnxruntime-web` (already installed), Web Audio, Vitest. Training — Python (openWakeWord, Piper TTS, torch/onnx), one-time Colab/rented GPU.

## Global Constraints

- **Pilot store: Sip & Kush ONLY** for any live mic test. Never punch/settle on other live stores.
- **Fallback is sacred:** with no model asset / unsupported browser / mic denied / flag off, `useSlingPosVoice` must behave EXACTLY as today (send-everything + server `detectWake`). No task may regress this.
- **No new server / no GPU in production.** Inference runs on the device CPU. GPU is one-time, offline, training only.
- **Wake phrase = "Suno Chotu"** (bare "Chotu" rejected — staff-nickname collisions + no acoustic context).
- **Engine-agnostic seam:** `createWakeEngine({ modelUrl, threshold, onWake }) → { start, stop, ready }`. The hook depends only on this shape; the real ONNX engine and test fakes both implement it.
- Client tests run under **Node 22 (x64)** via nvm: `cd client && npx vitest run <file>`.
- Client build check: `cd client && npx vite build`.

## File Structure

**Client (new):**
- `client/src/pages/owner/voice/wakeGate.js` — pure `shouldSend` decision (one responsibility, trivially testable).
- `client/src/pages/owner/voice/wakeWord.js` — real ONNX wake engine (`createWakeEngine`): mic → log-mel → model → threshold → `onWake`.
- `client/src/pages/owner/voice/wakeConfig.js` — resolves model URL + flag → whether to arm.

**Client (modify):**
- `client/src/pages/owner/voice/useSlingPosVoice.js` — start/stop the engine, thread `wakeReady`, gate `onSpeechEnd` via `shouldSend`, inject `createWakeEngine`.
- `client/src/pages/owner/voice/posVoiceLogic.js` — `detectWake` recognizes the "suno chotu" phrase and strips both leading wake tokens.

**Client (test):**
- `client/src/pages/owner/voice/__tests__/wakeGate.test.js`
- extend `client/src/pages/owner/voice/__tests__/posVoiceLogic.test.js`
- extend `client/src/pages/owner/voice/__tests__/useSlingPosVoice.test.js`

**Training (new, offline — not shipped except the final .onnx):**
- `tools/wakeword/` — `gen_data.py`, `train.py`, `eval.py`, `export_onnx.py`, `config.yaml`, `README.md`, `requirements.txt`.

**Asset:**
- `client/public/wake/suno_chotu.onnx` (+ any front-end model), committed once it clears the gate.

---

## Task 1: Pure send-gate helper (`wakeGate.js`)

**Files:**
- Create: `client/src/pages/owner/voice/wakeGate.js`
- Test: `client/src/pages/owner/voice/__tests__/wakeGate.test.js`

**Interfaces:**
- Produces: `shouldSend({ wakeReady, awake, ttsPlaying }) → boolean`. Consumed by Task 3.

- [ ] **Step 1: Write the failing test**

Create `client/src/pages/owner/voice/__tests__/wakeGate.test.js`:

```javascript
import { describe, it } from 'vitest';
import assert from 'node:assert/strict';
import { shouldSend } from '../wakeGate.js';

describe('shouldSend', () => {
  it('never sends while Sling is speaking (echo guard wins)', () => {
    assert.equal(shouldSend({ wakeReady: true, awake: true, ttsPlaying: true }), false);
    assert.equal(shouldSend({ wakeReady: false, awake: true, ttsPlaying: true }), false);
  });
  it('FALLBACK: engine not ready → always send (today\'s behavior)', () => {
    assert.equal(shouldSend({ wakeReady: false, awake: false, ttsPlaying: false }), true);
    assert.equal(shouldSend({ wakeReady: false, awake: true, ttsPlaying: false }), true);
  });
  it('WAKE-GATED: engine ready → send only when awake', () => {
    assert.equal(shouldSend({ wakeReady: true, awake: false, ttsPlaying: false }), false);
    assert.equal(shouldSend({ wakeReady: true, awake: true, ttsPlaying: false }), true);
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `cd client && npx vitest run src/pages/owner/voice/__tests__/wakeGate.test.js`
Expected: FAIL — `shouldSend` not found.

- [ ] **Step 3: Implement**

Create `client/src/pages/owner/voice/wakeGate.js`:

```javascript
// Pure decision for whether an utterance should be sent to STT.
//   ttsPlaying → never (echo guard, unchanged).
//   !wakeReady → always (FALLBACK: exactly today's behavior; server detectWake gates).
//   wakeReady  → only inside the attention window (on-device wake gated the send).
export function shouldSend({ wakeReady, awake, ttsPlaying }) {
  if (ttsPlaying) return false;
  if (!wakeReady) return true;
  return !!awake;
}
```

- [ ] **Step 4: Run to verify it passes**

Run: `cd client && npx vitest run src/pages/owner/voice/__tests__/wakeGate.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add client/src/pages/owner/voice/wakeGate.js client/src/pages/owner/voice/__tests__/wakeGate.test.js
git commit -m "feat(voice): pure shouldSend wake-gate helper"
```

---

## Task 2: `detectWake` recognizes the "suno chotu" phrase

**Files:**
- Modify: `client/src/pages/owner/voice/posVoiceLogic.js`
- Test: `client/src/pages/owner/voice/__tests__/posVoiceLogic.test.js`

**Interfaces:**
- Consumes/Produces: existing `detectWake(transcript) → { wake, rest }`. After this task, a leading run of wake tokens (`suno`, `chotu`, `sling`, spelling variants) is fully stripped so `rest` is the command only. Used by `useSlingPosVoice` (fallback path + wake-strip).

- [ ] **Step 1: Write the failing test**

Add to `client/src/pages/owner/voice/__tests__/posVoiceLogic.test.js` (inside the existing `detectWake` describe or a new one):

```javascript
describe('detectWake — "suno chotu" phrase (B.wake)', () => {
  it('strips the whole leading wake run, leaving only the command', () => {
    const r = detectWake('Suno Chotu, table 4 ka order le');
    assert.equal(r.wake, true);
    assert.equal(r.rest, 'table 4 ka order le');
  });
  it('bare "Suno Chotu" wakes with empty rest', () => {
    const r = detectWake('Suno Chotu.');
    assert.equal(r.wake, true);
    assert.equal(r.rest, '');
  });
  it('still supports bare "chotu" (back-compat)', () => {
    assert.equal(detectWake('chotu do chai').wake, true);
    assert.equal(detectWake('chotu do chai').rest, 'do chai');
  });
  it('plain speech does NOT wake', () => {
    assert.equal(detectWake('do cutting aur ek samosa').wake, false);
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `cd client && npx vitest run src/pages/owner/voice/__tests__/posVoiceLogic.test.js`
Expected: FAIL — "suno chotu" leaves `rest: 'chotu table 4 ka order le'` (only the first token stripped).

- [ ] **Step 3: Implement — add "suno" and strip the whole leading wake run**

In `client/src/pages/owner/voice/posVoiceLogic.js`, update the wake sets and `detectWake`:

```javascript
const WAKE_WORDS = new Set(['chotu', 'chhotu', 'chotoo', 'chottu', 'choto', 'sling', 'suno', 'sunno']);
const WAKE_FOLDS = new Set(['chotu', 'sling', 'suno'].map(foldToken));
```

Replace the body of `detectWake` so that once a wake token is found in the first 3 tokens, it consumes any immediately-following consecutive wake tokens too:

```javascript
export function detectWake(transcript) {
  const toks = norm(transcript).split(' ').filter(Boolean);
  const scan = Math.min(3, toks.length);
  for (let i = 0; i < scan; i++) {
    if (WAKE_WORDS.has(toks[i]) || WAKE_FOLDS.has(foldToken(toks[i]))) {
      // Consume the whole leading wake run ("suno chotu" → strip both).
      let j = i + 1;
      while (j < toks.length && (WAKE_WORDS.has(toks[j]) || WAKE_FOLDS.has(foldToken(toks[j])))) j += 1;
      return { wake: true, rest: toks.slice(j).join(' ') };
    }
  }
  return { wake: false, rest: toks.join(' ') };
}
```

- [ ] **Step 4: Run to verify it passes**

Run: `cd client && npx vitest run src/pages/owner/voice/__tests__/posVoiceLogic.test.js`
Expected: PASS (existing detectWake tests remain green).

- [ ] **Step 5: Commit**

```bash
git add client/src/pages/owner/voice/posVoiceLogic.js client/src/pages/owner/voice/__tests__/posVoiceLogic.test.js
git commit -m "feat(voice): detectWake recognizes 'suno chotu' phrase, strips full wake run"
```

---

## Task 3: Gate the send in `useSlingPosVoice` with an injectable wake engine

**Files:**
- Modify: `client/src/pages/owner/voice/useSlingPosVoice.js`
- Test: `client/src/pages/owner/voice/__tests__/useSlingPosVoice.test.js`

**Interfaces:**
- Consumes: `shouldSend` (Task 1), the wake API `wakeAttention`/`isAwake`/`isSpeaking` (existing `slingSpeaker.js`), and a new injectable `createWakeEngine({ onWake }) → { start, stop, ready }`.
- Produces: the hook now drops asleep utterances when a wake engine is ready, and posts everything when not (fallback). No new return fields required.

- [ ] **Step 1: Read the current hook**

Read `client/src/pages/owner/voice/useSlingPosVoice.js` and its existing test to match the DI pattern (it already injects `createVad`/`postUtterance`). Note `onSpeechEnd` currently posts unconditionally after the echo guard.

- [ ] **Step 2: Write the failing test**

Add to `client/src/pages/owner/voice/__tests__/useSlingPosVoice.test.js` — a fake wake engine + fake VAD driving `onSpeechEnd`. Follow the file's existing harness (it already builds a fake VAD and captures `onSpeechEnd`). Add:

```javascript
// Helper: a fake wake engine that reports ready and lets the test fire onWake().
function makeFakeWake() {
  let onWake;
  return {
    factory: (opts) => { onWake = opts.onWake; return { start() {}, stop() {}, ready: true }; },
    fire: () => onWake?.(),
  };
}

it('wake-gated: asleep utterance is NOT posted; after onWake it IS', async () => {
  const posted = [];
  const wake = makeFakeWake();
  let speechEnd;
  const createVad = ({ onSpeechEnd }) => { speechEnd = onSpeechEnd; return { start() {}, pause() {}, destroy() {} }; };
  renderHook(() => useSlingPosVoice({
    restaurantId: 'r1', enabled: true, autoStart: true, requireWake: true,
    onAction: () => {},
    createVad,
    createWakeEngine: wake.factory,
    postUtterance: async (_rid, _wav) => { posted.push(1); return { transcript: 'table 4', action: { action: 'none' } }; },
  }));
  await Promise.resolve();
  // asleep → dropped
  await act(async () => { await speechEnd(new Float32Array(16000)); });
  assert.equal(posted.length, 0);
  // wake fires → awake → next utterance posts
  act(() => { wake.fire(); });
  await act(async () => { await speechEnd(new Float32Array(16000)); });
  assert.equal(posted.length, 1);
});

it('fallback: wake engine not ready → posts regardless (today\'s behavior)', async () => {
  const posted = [];
  let speechEnd;
  const createVad = ({ onSpeechEnd }) => { speechEnd = onSpeechEnd; return { start() {}, pause() {}, destroy() {} }; };
  renderHook(() => useSlingPosVoice({
    restaurantId: 'r1', enabled: true, autoStart: true, requireWake: true,
    onAction: () => {},
    createVad,
    createWakeEngine: () => ({ start() {}, stop() {}, ready: false }),
    postUtterance: async () => { posted.push(1); return { transcript: 'x', action: { action: 'none' } }; },
  }));
  await Promise.resolve();
  await act(async () => { await speechEnd(new Float32Array(16000)); });
  assert.equal(posted.length, 1);
});
```

(Use the same `renderHook`/`act` imports the existing test file uses; if it uses a hand-rolled harness instead of `@testing-library/react`, mirror that.)

- [ ] **Step 3: Run to verify it fails**

Run: `cd client && npx vitest run src/pages/owner/voice/__tests__/useSlingPosVoice.test.js`
Expected: FAIL — `createWakeEngine` unused; asleep utterance is still posted.

- [ ] **Step 4: Implement the wake-engine wiring + send gate**

In `useSlingPosVoice.js`:

Import the gate and add a default no-op engine factory:

```javascript
import { shouldSend } from './wakeGate.js';

async function defaultCreateWakeEngine() {
  // Real engine lives in wakeWord.js; default is "no engine" so behavior is unchanged
  // until a caller injects the real factory (Task 4 wires the real one in).
  return { start: () => {}, stop: () => {}, ready: false };
}
```

Accept the new prop and track readiness:

```javascript
export default function useSlingPosVoice({
  restaurantId, enabled, onAction,
  createVad = defaultCreateVad,
  postUtterance = defaultPostUtterance,
  createWakeEngine = defaultCreateWakeEngine,
  autoStart = false,
  requireWake = true,
}) {
  // ...existing state...
  const wakeRef = useRef(null);
  const wakeReadyRef = useRef(false);
```

Gate the send inside `onSpeechEnd` — replace the current echo-guard/early-post section so it consults `shouldSend`:

```javascript
  const onSpeechEnd = useCallback(async (float32) => {
    if (mutedRef.current) return;
    const ttsPlaying = ttsAtStartRef.current || isSpeaking();
    ttsAtStartRef.current = false;
    if (!shouldSend({ wakeReady: wakeReadyRef.current, awake: isAwake(), ttsPlaying })) {
      // Dropped: either echo, or wake-gated while asleep (never hits STT — the cost/privacy win).
      return;
    }
    try {
      if (isAwake()) playEarcon(520, 45);
      const wav = pcmToWav(float32, 16000);
      const res = await postUtterance(restaurantId, wav);
      if (!res) return;
      if (res.transcript) setLastHeard(res.transcript);
      if (requireWake) {
        const { wake: wakeHeard, rest } = detectWake(res.transcript);
        const wasAwake = isAwake();
        if (wakeHeard) {
          wakeAttention(); setAwake(true);
          if (!rest) { onAction({ action: { action: 'wake_only' }, transcript: res.transcript, kind: res.kind }); return; }
        } else if (!wasAwake) {
          return;
        }
      }
      if (res.action?.action && res.action.action !== 'none') refreshAttention();
      onAction({ action: res.action, transcript: res.transcript, kind: res.kind, question: res.question });
    } catch (err) {
      console.warn('[sling-voice] utterance failed:', err?.response?.status, err?.response?.data || err?.message);
    }
  }, [restaurantId, postUtterance, onAction, requireWake]);
```

Start/stop the wake engine alongside the VAD (in the same `start`/`stop`/cleanup lifecycle). In `start()` after the VAD is created:

```javascript
      // Local wake engine — flips the attention window before onSpeechEnd, so ambient
      // utterances stay asleep and are never posted. Failure leaves ready:false → fallback.
      try {
        const engine = await createWakeEngine({
          onWake: () => { wakeAttention(); setAwake(true); playEarcon(880, 90); },
        });
        wakeRef.current = engine;
        wakeReadyRef.current = !!engine?.ready;
        engine?.start?.();
      } catch (e) {
        wakeReadyRef.current = false;
        console.debug('[sling-voice] wake engine unavailable — fallback to detectWake', e?.message);
      }
```

In `stop()` and the effect cleanup, tear it down:

```javascript
      wakeRef.current?.stop?.();
      wakeRef.current = null;
      wakeReadyRef.current = false;
```

- [ ] **Step 5: Run to verify it passes**

Run: `cd client && npx vitest run src/pages/owner/voice/__tests__/useSlingPosVoice.test.js`
Expected: PASS (existing hook tests remain green — with the default no-op engine, `ready:false` → fallback → unchanged).

- [ ] **Step 6: Full voice suite + commit**

Run: `cd client && npx vitest run src/pages/owner/voice/__tests__/`
Expected: PASS.

```bash
git add client/src/pages/owner/voice/useSlingPosVoice.js client/src/pages/owner/voice/__tests__/useSlingPosVoice.test.js
git commit -m "feat(voice): gate STT send on on-device wake engine (fallback-safe)"
```

---

## Task 4: Real ONNX wake engine + provisioning (`wakeWord.js`, `wakeConfig.js`)

**Files:**
- Create: `client/src/pages/owner/voice/wakeWord.js`
- Create: `client/src/pages/owner/voice/wakeConfig.js`
- Modify: `client/src/pages/owner/voice/useSlingPosVoice.js` (default factory → real one, gated by config)
- Test: `client/src/pages/owner/voice/__tests__/` (config resolver unit test; the ONNX/audio engine itself is smoke-verified live in Task 7)

**Interfaces:**
- Produces: `createWakeEngine({ modelUrl, threshold = 0.5, onWake, createSession?, getMic? }) → Promise<{ start, stop, ready }>`; `resolveWakeConfig(restaurant, env) → { armed, modelUrl, threshold }`.
- Consumes: `onnxruntime-web`, Web Audio, `hasPlanFeature`.

- [ ] **Step 1: Write the failing config test**

Add `client/src/pages/owner/voice/__tests__/wakeConfig.test.js`:

```javascript
import { describe, it } from 'vitest';
import assert from 'node:assert/strict';
import { resolveWakeConfig } from '../wakeConfig.js';

const flagOn = { flags: { posVoiceWakeWord: true } };
describe('resolveWakeConfig', () => {
  it('armed only when the flag is on AND a model url resolves', () => {
    assert.equal(resolveWakeConfig(flagOn, { VITE_WAKEWORD_MODEL_URL: '/wake/suno_chotu.onnx' }).armed, true);
    assert.equal(resolveWakeConfig({ flags: {} }, { VITE_WAKEWORD_MODEL_URL: '/wake/suno_chotu.onnx' }).armed, false);
    assert.equal(resolveWakeConfig(flagOn, {}).armed, false); // no url → not armed (fallback)
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `cd client && npx vitest run src/pages/owner/voice/__tests__/wakeConfig.test.js`
Expected: FAIL — `resolveWakeConfig` not found.

- [ ] **Step 3: Implement the config resolver**

Create `client/src/pages/owner/voice/wakeConfig.js`:

```javascript
// Decide whether to arm the on-device wake engine. Absent flag or model → not armed → the
// hook falls back to today's send-everything + server detectWake behavior.
const DEFAULT_MODEL = '/wake/suno_chotu.onnx';

export function resolveWakeConfig(restaurant, env = {}) {
  const flagOn = !!restaurant?.flags?.posVoiceWakeWord;
  // A url is present if explicitly set; the bundled default asset only counts when opted in.
  const modelUrl = env.VITE_WAKEWORD_MODEL_URL || (flagOn ? DEFAULT_MODEL : '');
  const threshold = Number(env.VITE_WAKEWORD_THRESHOLD) || 0.5;
  const armed = flagOn && !!modelUrl;
  return { armed, modelUrl, threshold };
}
```

- [ ] **Step 4: Run to verify it passes**

Run: `cd client && npx vitest run src/pages/owner/voice/__tests__/wakeConfig.test.js`
Expected: PASS.

- [ ] **Step 5: Implement the ONNX wake engine**

Create `client/src/pages/owner/voice/wakeWord.js`. The audio/ONNX path is smoke-verified live (Task 7), not unit-tested; keep the DSP in small named functions and inject `createSession`/`getMic` so they can be faked later if needed.

```javascript
// On-device wake engine. Mic → 16 kHz frames → log-mel → ONNX model → smoothed prob →
// threshold (with refractory debounce) → onWake(). All failures leave ready:false so the
// caller falls back. No network, no server — runs on the device CPU.
import * as ort from 'onnxruntime-web';

const SR = 16000;
const FRAME = 1280; // 80 ms hop at 16 kHz (matches openWakeWord streaming)

async function defaultGetMic() {
  return navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, sampleRate: SR, echoCancellation: true, noiseSuppression: true } });
}
async function defaultCreateSession(modelUrl) {
  return ort.InferenceSession.create(modelUrl, { executionProviders: ['wasm'] });
}

export async function createWakeEngine({ modelUrl, threshold = 0.5, onWake, createSession = defaultCreateSession, getMic = defaultGetMic }) {
  let session = null; let stream = null; let ctx = null; let node = null; let ready = false;
  let lastFire = 0; let smooth = 0;
  try {
    session = await createSession(modelUrl);
    ready = true;
  } catch (e) {
    console.debug('[wake] model load failed → fallback', e?.message);
    return { start: () => {}, stop: () => {}, ready: false };
  }

  async function infer(features) {
    // features: Float32Array log-mel window shaped to the model's input.
    const input = new ort.Tensor('float32', features, [1, features.length]);
    const out = await session.run({ [session.inputNames[0]]: input });
    return out[session.outputNames[0]].data[0]; // P(wake)
  }

  function start() {
    if (!ready || ctx) return;
    getMic().then((s) => {
      stream = s;
      ctx = new AudioContext({ sampleRate: SR });
      const src = ctx.createMediaStreamSource(stream);
      node = ctx.createScriptProcessor(FRAME, 1, 1);
      const melState = createMelState(); // rolling log-mel window
      node.onaudioprocess = async (ev) => {
        const pcm = ev.inputBuffer.getChannelData(0);
        const features = pushFrame(melState, pcm); // returns a model-ready window or null
        if (!features) return;
        const p = await infer(features);
        smooth = 0.6 * smooth + 0.4 * p; // EMA to cut single-frame spikes
        const now = ctx.currentTime * 1000;
        if (smooth >= threshold && now - lastFire > 1500) { lastFire = now; smooth = 0; onWake?.(); }
      };
      src.connect(node); node.connect(ctx.destination);
    }).catch((e) => { console.debug('[wake] mic failed → fallback', e?.message); ready = false; });
  }

  function stop() {
    try { node?.disconnect(); } catch { /* noop */ }
    try { ctx?.close(); } catch { /* noop */ }
    stream?.getTracks?.().forEach((t) => t.stop());
    node = null; ctx = null; stream = null;
  }

  return { start, stop, get ready() { return ready; } };
}

// --- log-mel front-end. Implemented to match the training feature config (Task 6 pins the
// exact n_fft / n_mels / window). Kept as small pure helpers. ---
function createMelState() { /* ring buffer of PCM + rolling mel frames; sized per config */ return { /* ... */ }; }
function pushFrame(state, pcm) { /* append pcm, compute new mel frames, return the model window when full, else null */ return null; }
```

> Note: `createMelState`/`pushFrame` are finalized in Task 6 once the training feature config
> (n_fft, hop, n_mels, window length) is pinned — the client front-end MUST match the training
> front-end exactly. If the exported model bundles its own mel front-end as an ONNX op (the
> openWakeWord melspectrogram model), `pushFrame` just buffers raw PCM windows and `infer` runs
> the mel-ONNX → embedding-ONNX → classifier chain instead. Task 6's export step decides which,
> and this file is completed to match.

- [ ] **Step 6: Wire the real engine into the hook behind config**

In `useSlingPosVoice.js`, replace the default factory usage so the real engine is used when armed. The cleanest seam: the caller (e.g. `OrderScreen`/`GlobalVoiceMic`) passes `createWakeEngine` from `wakeWord.js` and a resolved `modelUrl`/`threshold` when `resolveWakeConfig(...).armed`. Minimal change — default stays the no-op:

```javascript
// default remains defaultCreateWakeEngine (no-op, ready:false). Consumers that opt in pass:
//   const { armed, modelUrl, threshold } = resolveWakeConfig(restaurant, import.meta.env);
//   useSlingPosVoice({ ..., createWakeEngine: armed ? (o) => createWakeEngine({ ...o, modelUrl, threshold }) : undefined });
```

Update one consumer now (`GlobalVoiceMic.jsx` or the primary POS surface) to pass the armed factory; others can follow. Guard with `resolveWakeConfig` so nothing changes when unarmed.

- [ ] **Step 7: Build + full suite**

Run: `cd client && npx vitest run src/pages/owner/voice/__tests__/ && npx vite build`
Expected: tests PASS; build succeeds (onnxruntime-web already bundles; ensure the wasm assets resolve — if vite needs the ORT wasm path, set `ort.env.wasm.wasmPaths` to a bundled/CDN path, mirroring the VAD asset pinning already in the repo).

- [ ] **Step 8: Commit**

```bash
git add client/src/pages/owner/voice/wakeWord.js client/src/pages/owner/voice/wakeConfig.js client/src/pages/owner/voice/useSlingPosVoice.js client/src/pages/owner/voice/__tests__/wakeConfig.test.js
git commit -m "feat(voice): ONNX on-device wake engine + provisioning (armed by flag+model)"
```

> **Merge point:** Tasks 1–4 are safe to merge. With no `suno_chotu.onnx` and the flag off,
> `resolveWakeConfig().armed` is false → default no-op engine → `ready:false` → behavior is
> exactly today's. The gating machinery is live but dormant until Phase A ships a model.

---

## Task 5: Training data generation (`tools/wakeword/gen_data.py`)

**Files:**
- Create: `tools/wakeword/gen_data.py`, `tools/wakeword/config.yaml`, `tools/wakeword/requirements.txt`, `tools/wakeword/README.md`

**Interfaces:**
- Produces: `data/positives/*.wav` (many "Suno Chotu" clips), `data/negatives/*.wav`, and `data/manifest.csv` (path,label). Consumed by Task 6.

This task's deliverable is the datasets + manifest; acceptance is counts + a spot-listen, not a unit test.

- [ ] **Step 1: Pin the config**

Create `tools/wakeword/config.yaml`:

```yaml
phrase: "suno chotu"
sample_rate: 16000
positives:
  tts_voices:            # Piper voices (Hindi + Indian English); list the .onnx voices available locally
    - voices/hi_IN-pratham-medium.onnx
    - voices/hi_IN-priyamvada-medium.onnx
  per_voice: 400         # clips per voice before augmentation
  augment_per_clip: 4    # pitch/tempo/gain/noise/reverb variants each
hard_negatives:          # spoken, TTS-synthesized like positives
  - "chotu"
  - "chhota"
  - "chhoto"
  - "suno"
  - "chai to"
  - "photo"
  - "sun to"
negatives:
  common_voice_dir: data/common_voice   # downloaded hi + en clips
  noise_dir: data/noise                 # restaurant/ambient noise clips
  hours: 8
features:                # MUST match wakeWord.js front-end (Task 6 pins final)
  n_fft: 512
  hop: 160               # 10 ms
  n_mels: 32
  window_ms: 1000
```

- [ ] **Step 2: Implement `gen_data.py`**

Create `tools/wakeword/gen_data.py` that:
1. For each TTS voice, synthesize `per_voice` "Suno Chotu" clips (vary Piper length-scale/noise for prosody diversity).
2. For each clip, produce `augment_per_clip` augmentations: pitch shift (±2 semitones), tempo (0.9–1.1×), gain, mix a random `noise_dir` clip at 5–20 dB SNR, and convolve a random RIR (reverb).
3. Synthesize + augment the `hard_negatives` the same way, label 0.
4. Sample `negatives.hours` of Common Voice + noise, chop into `window_ms` windows, label 0.
5. Write everything as 16 kHz mono wav + a `manifest.csv`.

Use `piper` (already used in `voice-roundtrip.js`), `librosa`/`torchaudio` for augmentation, `soundfile` for IO. Provide the full script (a few hundred lines) with the augmentation functions concrete — no "add augmentation here" placeholders.

- [ ] **Step 3: Run + acceptance**

```bash
cd tools/wakeword && python -m venv .venv && . .venv/bin/activate && pip install -r requirements.txt
python gen_data.py --config config.yaml
```
Expected: `data/manifest.csv` with ≥ ~6–10k positive rows and a balanced/large negative set; `wc -l data/manifest.csv` reported; spot-play 5 random positives to confirm they clearly say "Suno Chotu".

- [ ] **Step 4: Commit (scripts only — NOT the wav corpus)**

Add `data/` to `tools/wakeword/.gitignore`. Commit scripts + config + README.

```bash
git add tools/wakeword/gen_data.py tools/wakeword/config.yaml tools/wakeword/requirements.txt tools/wakeword/README.md tools/wakeword/.gitignore
git commit -m "feat(wakeword): synthetic data generation for 'Suno Chotu'"
```

---

## Task 6: Train, evaluate, export (`tools/wakeword/{train,eval,export_onnx}.py`)

**Files:**
- Create: `tools/wakeword/train.py`, `tools/wakeword/eval.py`, `tools/wakeword/export_onnx.py`
- Create (output): `client/public/wake/suno_chotu.onnx`, `tools/wakeword/metrics.md`

**Interfaces:**
- Produces: `suno_chotu.onnx` (input = log-mel window per `config.yaml`; output = P(wake) in [0,1]) + a metrics report. Consumed by Task 4's `wakeWord.js` (feature config MUST match) and Task 7.

Deliverable-gated (metrics), not unit-TDD. Prefer the **openWakeWord** training utilities where they fit (they implement this exact synthetic-data → small-model recipe and export ONNX); `train.py` may wrap them rather than hand-roll a loop.

- [ ] **Step 1: Implement `train.py`**

Build a small classifier over the `config.yaml` log-mel window (openWakeWord-style: optional pretrained speech-embedding front-end + a small dense/GRU head, or a compact DS-CNN). Train on `data/manifest.csv` with a class-balanced sampler; hold out 15% (stratified, and hold out entire noise sources so ambient generalization is measured). Save the best checkpoint by validation loss.

- [ ] **Step 2: Implement `eval.py` — the acceptance gate**

Compute on the held-out set:
- **false-reject rate** on held-out "Suno Chotu" positives at the operating threshold,
- **false-accepts per hour** on the held-out ambient/negative hours,
and sweep the threshold to produce an ROC/DET point. Write `metrics.md` with the curve, the chosen threshold, and the two headline numbers.

**Gate (must pass to proceed):** false-accepts ≤ ~1–2 / hour on held-out ambient AND false-reject ≤ ~5–10% at that threshold. If it fails, iterate (more/harder negatives, more positive prosody variety, bigger head) — or, per the spec, fall back to escalating the phrase. Record the outcome in `metrics.md`.

- [ ] **Step 3: Implement `export_onnx.py`**

Export the trained model to ONNX (opset the `onnxruntime-web` version supports). Decide the front-end split and **write it down in `metrics.md`**: either (a) bundle mel+embedding as ONNX ops (client just buffers PCM windows), or (b) export the classifier only (client computes log-mel matching `config.yaml`). Whichever is chosen, finalize `wakeWord.js`'s `createMelState`/`pushFrame`/`infer` in Task 4 to match, and pin the exact `n_fft/hop/n_mels/window_ms` used.

- [ ] **Step 4: Run the pipeline (one-time GPU)**

```bash
cd tools/wakeword && . .venv/bin/activate
python train.py --config config.yaml --out runs/suno_chotu
python eval.py  --run runs/suno_chotu --config config.yaml   # writes metrics.md; MUST clear the gate
python export_onnx.py --run runs/suno_chotu --out ../../client/public/wake/suno_chotu.onnx
```
Expected: `metrics.md` clears the gate; `suno_chotu.onnx` is ≤ ~1–2 MB.

- [ ] **Step 5: Commit the model + report + scripts**

```bash
git add tools/wakeword/train.py tools/wakeword/eval.py tools/wakeword/export_onnx.py tools/wakeword/metrics.md client/public/wake/suno_chotu.onnx
git commit -m "feat(wakeword): train+eval+export 'Suno Chotu' model (clears offline gate)"
```

---

## Task 7: Finalize front-end match, arm the flag, live verify on Sip & Kush

**Files:**
- Modify: `client/src/pages/owner/voice/wakeWord.js` (finalize `createMelState`/`pushFrame`/`infer` to the exported model)
- Modify: the consumer surface(s) to pass the armed factory (from Task 4 Step 6)

- [ ] **Step 1: Match the client front-end to the exported model**

Finalize `wakeWord.js` per Task 6's export decision (mel-ONNX chain vs client-side log-mel with the pinned `n_fft/hop/n_mels/window_ms`). Build: `cd client && npx vite build` — succeeds and the ORT wasm + model asset resolve.

- [ ] **Step 2: Arm the flag on Sip & Kush**

Set `restaurant.flags.posVoiceWakeWord = true` for Sip & Kush (a small `server/src/scripts/enable-wakeword.js`, mirroring `enable-posvoice.js`), and ensure the model asset is served at `/wake/suno_chotu.onnx`.

- [ ] **Step 3: Live mic verify (the behavioral gate)**

On the running dev stack pointed at Sip & Kush, counter Fast POS:
- **Cost/privacy:** with the mic on and NO one saying the phrase, the Network tab shows **no POST** to `/pos/voice/utterance` during ambient chatter (the win).
- **Wake works:** "Suno Chotu, table 4 ka order le" → instant earcon → the utterance posts → command runs.
- **False wakes:** run a real shift-like period; count spurious wakes; if too high, raise `VITE_WAKEWORD_THRESHOLD` or iterate Task 6.
- **Fallback:** unset the flag / remove the model → confirm behavior returns to send-everything (today's) with no errors.

- [ ] **Step 4: Checkpoint — commit, push, memory**

```bash
git add -A && git commit -m "feat(wakeword): finalize client front-end + arm Sip & Kush"
git push origin sling-kds-voice
```
Update `project_sling_unified_voice.md` with the wake-word status + `metrics.md` headline numbers.

---

## Self-Review

**Spec coverage:**
- On-device gating (cost/privacy) → Tasks 1, 3 (shouldSend + hook gate). ✓
- Total fallback → Task 1 (`!wakeReady`→send), Task 4 (`resolveWakeConfig.armed`), verified Task 7 Step 3. ✓
- "Suno Chotu" phrase + strip → Task 2 (detectWake). ✓
- Train-our-own model, openWakeWord recipe, offline metrics gate → Tasks 5, 6. ✓
- Browser ONNX inference, no server/GPU → Task 4 (`wakeWord.js`, wasm EP). ✓
- Flag/provisioning per store → Task 4 (`wakeConfig`), Task 7 (enable script). ✓
- Live verify Sip & Kush only → Task 7. ✓
- Front-end/training feature-config parity → called out in Tasks 4, 6, 7 (single source: `config.yaml`). ✓

**Placeholder scan:** Client tasks (1–4) carry full code. Training tasks (5–6) are deliverable-gated with concrete configs/commands/acceptance metrics rather than line-by-line ML (a full training loop is inherently iterative); the one deferred detail — the mel front-end split — is explicitly pinned to `config.yaml` and finalized in Task 7, not left vague.

**Type/naming consistency:** `createWakeEngine({ modelUrl, threshold, onWake }) → { start, stop, ready }` identical across `wakeWord.js`, the hook default, and the test fake. `shouldSend({ wakeReady, awake, ttsPlaying })` identical in helper, tests, and hook. `resolveWakeConfig(restaurant, env) → { armed, modelUrl, threshold }` consistent. Flag `posVoiceWakeWord` and asset `/wake/suno_chotu.onnx` consistent across Tasks 4, 6, 7.

**Risk called out:** the training feature config and the client front-end must match exactly — made a single-source (`config.yaml`) concern and the reason Task 7 finalizes `wakeWord.js` after export. Bare-phrase false-wake risk is handled by the Task 6 gate with an escalation fallback per spec.
