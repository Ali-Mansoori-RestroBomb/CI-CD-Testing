# Sling Unified Voice — On-Device Wake Word ("Suno Chotu"), Slice A: Wake-Gating

**Date:** 2026-07-17 (revised — supersedes the earlier Porcupine draft of this file)
**Branch:** `sling-kds-voice`
**Pilot store:** Sip & Kush only
**Status:** Design approved — ready for implementation plan

## Context

Sling POS voice is "always-on": the browser VAD (`@ricky0123/vad-web`) cuts every spoken
utterance, WAV-encodes it, and **POSTs it to Sarvam STT** — and only *after* the transcript
returns does the client check it for the wake word (`detectWake` in `posVoiceLogic.js`). So
today we pay ~₹0.03 to transcribe **every ambient sentence** just to look for the wake word,
and ambient restaurant audio (staff + customers) leaves the device continuously.

An **on-device wake word** runs a tiny keyword model locally, in the browser, on the device
**CPU**. Nothing is sent to STT until the wake phrase is heard locally. This makes hands-free
always-on **affordable** (STT only fires on real commands), **private** (ambient audio never
leaves the device), and gives an instant local wake ack. It also later unlocks streaming STT
(Slice B — out of scope here).

### Decisions (from brainstorming)

1. **Engine = train our own** small wake-word model via the **openWakeWord recipe** (synthetic
   data → small classifier → ONNX), run in-browser via `onnxruntime-web` (already installed).
   Chosen over Porcupine (paid at fleet scale) and sherpa-onnx KWS (tens-of-MB English model,
   build-WASM-from-source). Ours is **free forever, ~100–500 KB, no vendor, best accent fit**.
2. **Wake phrase = "Suno Chotu"** (keeps the "Chotu" brand; the distinctive prefix is required
   because (a) "Chotu" is often a real staff nickname → constant collisions, (b) an *acoustic*
   detector has no first-3-token context the transcript gate had, and (c) short single words
   need far more negative data to train to a low false-accept rate).
3. **Scope = wake-gating only.** Streaming STT is a separate follow-on (Slice B).
4. **Fallback = total.** No model / unsupported browser / mic denied / flag off → keep **today's**
   behavior exactly (send-everything + server `detectWake`). Wake-gating can never regress.
5. **No new server / no GPU in production.** Inference is on-device CPU. A GPU is used **once,
   offline**, only to train the model (Colab/rental), then we ship the ONNX file.

## Architecture — two halves

The project splits into an offline **training pipeline** (Phase A → produces `suno_chotu.onnx`)
and the **client integration** (Phase B → runs it + gates the send). Phase B is built and
unit-tested against a mock model **before** Phase A finishes, so they don't block each other.

### Phase A — training pipeline (offline, one-time) → `suno_chotu.onnx`

Lives in a self-contained directory `sling-agentic-module/wakeword/` (Python; the brain venv
already exists there) or a standalone `tools/wakeword/`. Produces the model artifact + a
metrics report; **not** shipped to the browser bundle except for the final `.onnx`.

- **Positives:** Piper TTS (multiple Hindi/Indian-English voices — already used in
  `server/src/scripts/voice-roundtrip.js`) synthesizes thousands of "Suno Chotu" clips across
  voices, then augmentation: pitch/tempo/gain shifts, additive **restaurant background noise**,
  and room reverb (RIR). Target ≥ a few thousand varied positives.
- **Negatives:** an open speech corpus (Mozilla Common Voice hi + en) + ambient/restaurant
  noise clips + **hard negatives** ("chotu" alone, "chhota", "chhoto", "suno", "chai to",
  "photo", "sun to") so the model learns the *phrase*, not either word.
- **Features + model:** log-mel spectrogram frames → openWakeWord-style classifier (a
  pretrained speech-embedding front-end + a small trained head is the data-efficient default;
  a compact DS-CNN trained end-to-end on log-mel is the fallback if the embedding dependency is
  awkward to export). Streaming-friendly (sliding window).
- **Export:** ONNX (the model, plus the mel/embedding front-end as ONNX where needed) runnable
  by `onnxruntime-web`. Final artifact(s) committed under `client/public/wake/` (or CDN).
- **Offline acceptance gate (hard):** on a **held-out** set, measure
  - **false-reject rate** on held-out "Suno Chotu" positives (target: low miss rate at the
    chosen threshold), and
  - **false-accepts per hour** on hours of held-out ambient speech/noise that never contains
    the phrase (target: near-zero).
  Only a model that clears the gate proceeds to the browser. The report (curves + chosen
  threshold + boost) is committed alongside the model.
- **Runs once** on a Colab/rented GPU (or CPU, slower). Documented, reproducible script; not a
  running service.

### Phase B — browser inference + integration (client)

Reuses the **engine-agnostic** wake abstraction (unchanged from the earlier design):

- **`client/src/pages/owner/voice/wakeWord.js`** — `createWakeEngine({ modelUrl, threshold,
  onWake }) → { start(), stop(), ready }`. Loads the ONNX via `onnxruntime-web`; opens an
  `AudioContext` (16 kHz) mic tap; per frame computes log-mel and runs the model; when the
  smoothed probability crosses `threshold` (with a refractory debounce), calls `onWake()`.
  Any load/init failure leaves `ready: false` and is swallowed (logged, never thrown).
- **`client/src/pages/owner/voice/wakeGate.js`** — pure, unit-tested helper:
  ```
  shouldSend({ wakeReady, awake, ttsPlaying }):
    if (ttsPlaying) return false          // existing echo guard, unchanged
    if (!wakeReady)  return true          // FALLBACK: behave exactly as today
    return awake                          // WAKE-GATED: only send inside the attention window
  ```
- **`useSlingPosVoice.js`** — starts/stops the wake engine alongside the VAD, injects
  `createWakeEngine` (default real; tests pass a fake), and in `onSpeechEnd` decides whether to
  POST via `shouldSend`. On `onWake` it calls `wakeAttention()` (the 30 s window API already in
  `slingSpeaker.js`) + plays the instant earcon. Porcupine-style compound one-breath
  ("Suno Chotu, table 4 ka order le") works because wake fires mid-utterance → awake by
  `onSpeechEnd` → the whole utterance is sent → the server's `detectWake` still strips the wake
  words → command runs. `detectWake` gains "suno" as a leading wake token.
- **Mic sharing:** the wake engine's AudioContext tap and the VAD run as two mic consumers for
  v1; unifying onto one fanned-out MediaStream is a follow-on if a device conflicts.

### Provisioning & flag

Arm the wake engine only when all are present, else fallback:
- **Model asset** at `client/public/wake/suno_chotu.onnx` (+ any front-end model), or a
  `VITE_WAKEWORD_MODEL_URL`.
- **Flag** `hasPlanFeature(restaurant, 'posVoiceWakeWord')` (or `restaurant.flags`) — on per
  store, Sip & Kush first.
Absent any → `ready: false` → unchanged behavior. Safe to merge with nothing provisioned.

## Behavior details

- **Instant wake ack:** `onWake` plays the existing short earcon — no round-trip.
- **False wakes:** tuned by `threshold` (and the training hard-negatives). The gate targets
  near-zero false-accepts/hour; a false wake only opens a harmless 30 s listen window.
- **Lifecycle:** the wake engine starts on mic-on and is destroyed on mic-off/unmount, mirroring
  the VAD generation-guard cleanup (no leaked worker/stream/AudioContext).
- **"suno" stays in the command:** the server strips both "suno" and "chotu" via `detectWake`
  before resolving, so "Suno Chotu, table 4…" resolves to "table 4…".

## Testing

1. **Offline metrics gate (Phase A)** — held-out false-reject + false-accepts/hour report; the
   model is the deliverable and the report is its acceptance test.
2. **Pure gate helper (Phase B)** — `shouldSend` truth table (tts drops; `!wakeReady` always
   sends; wakeReady sends iff awake).
3. **`useSlingPosVoice` with an injected fake wake engine** — asleep+wakeReady → NOT posted;
   fake fires `onWake` → next utterance IS posted; `wakeReady:false` → posts regardless.
4. **`detectWake`** — "suno chotu …" recognized as wake + correct `rest`.
5. **Live mic verify on Sip & Kush** — network tab shows **no POST** on ambient chatter;
   "Suno Chotu, table 4 ka order le" wakes + runs; measure real false-wakes over a shift;
   disabling the model falls back to today's behavior.

## Files

**Training (new, offline):** `tools/wakeword/` (or `sling-agentic-module/wakeword/`) — data-gen,
train, eval, export scripts + a README; outputs `client/public/wake/suno_chotu.onnx` + metrics.

**Client (new):** `wakeWord.js` (ONNX engine), `wakeGate.js` (pure `shouldSend`).
**Client (modify):** `useSlingPosVoice.js` (start/stop engine, gate send, inject factory);
`posVoiceLogic.js` `detectWake` (+ "suno"); `package.json` if any mel helper is added.
**Client (test):** `__tests__/wakeGate.test.js`; extend `useSlingPosVoice.test.js` and
`posVoiceLogic.test.js`.
**Asset:** `client/public/wake/suno_chotu.onnx` (committed once trained).

## Out of scope (follow-ons)

- **Streaming STT (Slice B)** — the ~500 ms per-command latency cut.
- Shared single-MediaStream mic optimization.
- Native / print-agent-android wake word.
- Retraining to a different phrase (only if the gate rejects "Suno Chotu").
- Server changes — none; `detectWake` (+"suno") and the STT path are otherwise untouched.
