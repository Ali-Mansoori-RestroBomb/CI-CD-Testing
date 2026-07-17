# Sling Unified Voice — On-Device Wake Word ("Chotu"), Slice A: Wake-Gating

**Date:** 2026-07-17
**Branch:** `sling-kds-voice`
**Pilot store:** Sip & Kush only
**Status:** Design approved — ready for implementation plan

## Context

Sling POS voice is "always-on": the browser VAD (`@ricky0123/vad-web`) cuts every spoken
utterance, WAV-encodes it, and **POSTs it to Sarvam STT** — and only *after* the transcript
comes back does the client check it for the wake word "chotu" (`detectWake` in
`posVoiceLogic.js`). So today we pay ~₹0.03 to transcribe **every ambient sentence** just to
look for the wake word, and ambient audio leaves the device continuously.

An **on-device wake word** runs a small keyword model locally in the browser. Nothing is
sent to STT until "Chotu" is heard locally. This makes always-on ≈ free, keeps ambient audio
on the device, and gives an instant local wake acknowledgement. It also unlocks streaming STT
later (Slice B) — **out of scope here.**

### What already exists (verified)

- `useSlingPosVoice` (`client/src/pages/owner/voice/useSlingPosVoice.js`) — VAD loop with an
  **injectable** `createVad` factory, an echo guard (drops utterances overlapping Sling's own
  TTS via `isSpeaking()`), and a `requireWake` path that calls `detectWake(transcript)`
  server-round-trip-side.
- Attention API in `client/src/services/slingSpeaker.js`: `wakeAttention()` (30s window),
  `refreshAttention()`, `isAwake()`, `isSpeaking()`.
- Server strips "chotu" from the command and resolves it (`posVoice.controller.js` +
  `detectWake`), so a compound "chotu <command>" already works end-to-end.
- Deps already present: `@ricky0123/vad-web`, `onnxruntime-web`. **New dep:**
  `@picovoice/porcupine-web` + `@picovoice/web-voice-processor`.

## Decisions (from brainstorming)

1. **Engine:** Porcupine Web with a **custom "Chotu"** keyword. Build/verify against a free
   **built-in keyword** (e.g. "Jarvis") now; the custom `chotu.ppn` drops in with **zero code
   change** (env + asset file only).
2. **Scope:** wake-gating only. Streaming STT is a separate follow-on (Slice B).
3. **Fallback:** if the AccessKey/`.ppn` is absent, the browser is unsupported, or Porcupine
   fails to init → keep **today's** behavior exactly (send-everything + server `detectWake`).
   Wake-gating is a pure enhancement layer; it can never regress the current flow.

## Architecture

### 1. Wake-engine module — `client/src/pages/owner/voice/wakeWord.js`

Thin wrapper over `@picovoice/porcupine-web` + `@picovoice/web-voice-processor`. Runs
Porcupine continuously and locally; on a keyword hit it opens the attention window and plays
the instant "heard" earcon. Factory shape mirrors the existing injectable `createVad`:

```
createWakeEngine({ accessKey, keyword, sensitivity = 0.5, onWake }) → { start(), stop(), ready }
```

- `keyword` — either a built-in enum (dev/pilot) or `{ label, publicPath }` pointing at the
  custom `chotu.ppn`.
- `onWake()` — fired on each detection; the caller wires it to `wakeAttention()` + earcon.
- `ready` — `false` until `PorcupineWorker.create` + `WebVoiceProcessor.subscribe` succeed;
  any throw (bad key, unsupported, mic denied) leaves `ready: false` and is swallowed
  (logged, never thrown) so the caller falls back.

### 2. The one behavioral change — gate the SEND in `useSlingPosVoice`

New input: `wakeEngineReady` (bool) + an injectable `createWakeEngine` (default = the real
one; tests pass a fake). The hook starts the wake engine alongside the VAD and, in
`onSpeechEnd`, decides whether to send via a **pure, unit-tested helper**:

```
shouldSend({ wakeReady, awake, ttsPlaying }):
  if (ttsPlaying) return false          // existing echo guard, unchanged
  if (!wakeReady)  return true          // FALLBACK: behave exactly as today (server detectWake gates)
  return awake                          // WAKE-GATED: only send inside the attention window
```

- `ttsPlaying` = `ttsAtStartRef.current || isSpeaking()` (the existing echo guard).
- When wake-gated and asleep → the utterance is **dropped, never POSTed** (the cost/privacy win).
- Porcupine's `onWake` calls `wakeAttention()` **before** `onSpeechEnd`, so the compound
  one-breath "chotu table 4 ka order le" is awake by send time → sent → the server's
  `detectWake` strips "chotu" → command runs. Unchanged downstream.
- After wake, `refreshAttention()` (already called on any understood command) keeps the 30s
  window open for follow-up commands without re-saying "chotu" — unchanged.

`detectWake` stays in place: it still strips "chotu" from the command server-side, and it is
the sole wake gate in the fallback path.

### 3. Wiring in the consumers

`OrderScreen.jsx`, `SpotMapPage.jsx`, `QsrPosPage.jsx`, and `GlobalVoiceMic.jsx` already call
`useSlingPosVoice`. The hook internally owns the wake engine, so consumers need **no change**
beyond passing the provisioning config (accessKey/keyword/flag), which the hook reads from a
single shared source (below). The mic UI's "awake" pulse already reflects `isAwake()`.

## Provisioning & config

A small resolver (in the hook or a `wakeConfig.js` helper) decides whether to arm the wake
engine, from three inputs — **all must be present**, else fallback:

- **AccessKey:** `import.meta.env.VITE_PORCUPINE_ACCESS_KEY`.
- **Keyword:** default built-in (`'Jarvis'`) for dev/pilot; if `VITE_PORCUPINE_CHOTU_PATH`
  (or a bundled `client/public/wake/chotu.ppn`) is present, use the custom keyword instead.
  The Porcupine params model (`.pv`) is bundled likewise.
- **Flag:** `hasPlanFeature(restaurant, 'posVoiceWakeWord')` (or `restaurant.flags`) — armed
  per store, Sip & Kush first. Off → fallback (unchanged behavior).

Absent any of these → `wakeEngineReady === false` → fallback. This means merging the code is
safe with no keys configured: every store keeps today's behavior until explicitly provisioned.

## Behavior details

- **Instant wake ack:** on `onWake`, play the existing short earcon (`playEarcon`) so staff
  hear the mic "opened" with no round-trip.
- **False wakes:** Porcupine fires on any acoustic "chotu" (incl. ambient "chotu bhai") — it
  can't use the transcript's first-3-token trick. Mitigation: conservative default sensitivity
  (0.5), and a false wake only opens a harmless 30s listen window (any ambient command still
  has to resolve). Sensitivity is configurable; deeper tuning is a follow-on.
- **Mic sharing:** VAD keeps owning the mic for segmentation; Porcupine runs as a **second**
  mic consumer that only sets the awake bit. Two `getUserMedia` streams is the v1 approach; if
  a device conflicts, unifying onto one fanned-out MediaStream is a follow-on.
- **Lifecycle:** the wake engine starts when the mic turns on and is destroyed on mic-off /
  unmount, mirroring the VAD generation-guard cleanup (no leaked worker/stream).

## Testing

1. **Pure gate helper** — `shouldSend` truth table: ttsPlaying always drops; `!wakeReady` →
   always send (fallback); wakeReady → send iff awake. New unit test file.
2. **`useSlingPosVoice` with an injected fake wake engine** — assert: (a) asleep + wakeReady →
   utterance NOT posted; (b) fake fires `onWake` → `isAwake()` true → next utterance IS posted;
   (c) `wakeReady: false` → posts regardless (fallback). Uses the existing DI + fake-VAD test
   harness.
3. **Live mic verify on Sip & Kush** — arm with the built-in keyword: confirm ambient chatter
   is not transcribed (network tab shows no POST), "Jarvis/Chotu … table 4 ka order le" wakes
   + runs, and disabling the key falls back to today's behavior. Swap in `chotu.ppn` when ready.

## Files

**Client (new):**
- `client/src/pages/owner/voice/wakeWord.js` — Porcupine wrapper + `createWakeEngine`.
- `client/src/pages/owner/voice/wakeGate.js` — pure `shouldSend` helper (kept separate so it's
  trivially unit-testable and importable by the hook).

**Client (modify):**
- `client/src/pages/owner/voice/useSlingPosVoice.js` — start/stop the wake engine, thread
  `wakeEngineReady`, gate `onSpeechEnd` via `shouldSend`, inject `createWakeEngine`.
- provisioning resolver (small `wakeConfig.js` or inline in the hook).
- `client/package.json` — add `@picovoice/porcupine-web`, `@picovoice/web-voice-processor`.

**Client (test):**
- `client/src/pages/owner/voice/__tests__/wakeGate.test.js`
- extend `client/src/pages/owner/voice/__tests__/useSlingPosVoice.test.js` (fake wake engine).

**Assets (provisioning, added when the model lands):**
- `client/public/wake/chotu.ppn`, `client/public/wake/porcupine_params.pv` (or CDN paths).

## Out of scope (follow-ons)

- **Streaming STT (Slice B)** — the ~500ms per-command latency cut.
- Shared single-MediaStream mic (only if two-stream conflicts on a device).
- Native / Porcupine-Android wake word (the print-agent/native path).
- False-wake sensitivity tuning beyond a sane default; multi-keyword or per-store custom words.
- Server-side changes — none; `detectWake` and the STT path are untouched.
