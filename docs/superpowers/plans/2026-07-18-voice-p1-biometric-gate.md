# Sling Voice P1 — Biometric Wake Gate + Enrollment Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the wake word only wake for *enrolled staff voices* — a compact on-device speaker encoder embeds the wake utterance, compares (cosine) against enrolled voiceprints, and opens+locks the session only on a match; strangers/TV/customers get no wake.

**Architecture:** Layer 2 of the 4-gate spec (`docs/superpowers/specs/2026-07-18-sling-voice-biometric-speaker-lock-design.md`). A pretrained speaker encoder is exported to an e2e ONNX (waveform → L2-normalized embedding), loaded in `onnxruntime-web` alongside the existing wake model. Enrollment records ~5 "Suno Chotu" clips, embeds each on-device, stores the **mean L2-normalized vector** (a non-reversible embedding, never raw audio) on the Restaurant. The biometric gate runs in `useSlingPosVoice.onSpeechEnd` — it already holds the wake utterance audio — comparing the embedding to enrolled voiceprints delivered on the restaurant payload. Match → open session + lock `subjectId`; no match → stay asleep silently. Everything is flag-gated (`flags.posVoiceBiometric`, off by default) and falls back to L1-only (today's behavior) when no encoder/enrollments are present.

**Tech Stack:** Python (PyTorch + onnx + onnxruntime) for the encoder spike/export; `onnxruntime-web` (WASM) client-side; React + Zustand client; Node/Express + Mongoose server; node `--test` (server .mjs) + vitest (client) for tests; pytest for the encoder spike.

## Global Constraints

- **On-device only.** Encoder runs in `onnxruntime-web` (WASM) — same runtime/version as the wake model (`onnxruntime-web@1.27.0`, CDN-pinned in `wakeWord.js`). No embedding audio leaves the device before a verified wake.
- **Encoder size ≤ ~6 MB** (int8-quantized). Larger fails the spike gate.
- **Pretrained, not hand-trained** — training our own needs VoxCeleb-scale data (rejected).
- **Voiceprints are non-reversible embeddings** (float vectors), never raw audio. Never logged.
- **Flag-gated & safe-by-default.** `restaurant.flags.posVoiceBiometric` off by default. Absent encoder asset OR zero enrollments → biometric disabled → L1-only wake (today's behavior), never a hard block on voice.
- **Drop-on-ambiguous.** A wake that doesn't clearly match an enrolled voice stays asleep **silently** (no earcon → no feedback to a stranger/TV).
- **No L1 regression.** The wake model, energy gate, "suno" behavior, and 22s window are unchanged. Biometric is strictly additive.
- **UI uses real inline SVG icons, never emoji** (project rule). Client has no icon lib.
- **ES modules** server-side. Dev server flags use `=true` not `=1`. Do not break B.1/B.2 flows or the existing 54 voice tests.
- **Embedding contract (produced by Task 1, consumed by 4–8):** e2e ONNX `speaker_encoder.onnx`, input `waveform` shape `[1, N]` float32 16 kHz mono (N = the utterance length, dynamic axis), output `embedding` shape `[1, D]` float32, **already L2-normalized** inside the graph. `D` is fixed by the chosen model (record it in the spike's `EMBED_DIM`). Cosine similarity of two outputs = their dot product (since unit-norm).

---

## File Structure

**Encoder (tools):**
- `tools/speaker/export_encoder.py` — source/convert the chosen pretrained encoder → e2e ONNX (waveform→L2-norm embedding), int8-quantize.
- `tools/speaker/eval_encoder.py` — validate separation (same-speaker cosine ≫ cross-speaker) on recorded + public samples; print EER-ish separation.
- `tools/speaker/README.md` — which model won the spike, its `EMBED_DIM`, input/output, size, op-compat notes.
- `client/public/wake/speaker_encoder.onnx` — the shipped encoder asset (served like `suno_chotu.onnx`).

**Client:**
- `client/src/pages/owner/voice/speakerEmbed.js` — load encoder ONNX; `createEmbedder({modelUrl})` → `{ embed(float32) → Float32Array(D), ready }`; plus pure `cosine(a,b)` and `bestMatch(vec, enrollments, threshold)`.
- `client/src/pages/owner/voice/__tests__/speakerEmbed.test.js` — pure-fn tests (cosine, bestMatch) with an injected fake session.
- `client/src/pages/owner/voice/enrollVoice.js` — pure enrollment helpers: `meanNormalize(vectors) → Float32Array`, `enrollmentComplete(count)`.
- `client/src/pages/owner/voice/__tests__/enrollVoice.test.js`.
- `client/src/pages/owner/voice/wakeConfig.js` (modify) — extend `resolveWakeConfig` to return `{ biometric: { enabled, encoderUrl, enrollments, acceptThreshold } }`.
- `client/src/pages/owner/voice/useSlingPosVoice.js` (modify) — inject an optional `verifySpeaker(float32) → {subjectId,label}|null`; gate wake on it; lock the matched subject.
- `client/src/components/sling/GlobalVoiceMic.jsx` (modify) — build the embedder from config, pass `verifySpeaker` into the hook.
- `client/src/components/sling/VoiceEnrollPanel.jsx` — owner self-enroll UI (record 5 → progress → save/delete).
- `client/src/api/voiceEnroll.js` — `saveEnrollment({label, vector, dim})`, `deleteEnrollment(id)`, `listEnrollments()`.

**Server:**
- `server/src/models/Restaurant.js` (modify) — add `flags.posVoiceBiometric` (Boolean) + `voiceEnrollments: [{ label, staffId?, vector:[Number], dim, enrolledAt }]`.
- `server/src/controllers/voiceEnroll.controller.js` — list/create/delete enrollments (owner/manager).
- `server/src/routes/voiceEnroll.routes.js` — `GET/POST/DELETE /restaurants/me/voice/enrollments`.
- Restaurant serializer (wherever `/restaurants/me` and getMe shape the payload) — include `flags.posVoiceBiometric` + a **sanitized** `voiceEnrollments` (label, id, staffId, dim — **omit the raw vector only if we decide not to ship it**; the client NEEDS the vector to compare, so ship `vector` too, but never log it).
- `server/src/models/__tests__/*` + controller tests (node `--test`).
- `server/src/scripts/enable-voice-biometric.js` — arm `flags.posVoiceBiometric` for one restaurant by name (mirror `enable-wakeword.js`).

---

## Task 1: SPIKE — pick + export a browser-runnable speaker encoder

**This is a de-risking spike, not TDD.** Its output is the `speaker_encoder.onnx` asset + a locked embedding contract. Downstream tasks depend only on that contract, so they can proceed once the gate passes.

**Files:**
- Create: `tools/speaker/export_encoder.py`, `tools/speaker/eval_encoder.py`, `tools/speaker/README.md`
- Output: `client/public/wake/speaker_encoder.onnx`

**Candidates, evaluate in this order (stop at the first that passes the gate):**
1. **WeSpeaker** published ONNX (e.g. `voxceleb_resnet34_LM` / a CAM++ export) — already ONNX; check size + op-compat.
2. **3D-Speaker CAM++** (`speech_campplus_sv`) small ONNX.
3. **SpeechBrain ECAPA-TDNN** (`spkrec-ecapa-voxceleb`) — export via `torch.onnx`; attentive stat pooling ops must map to ort-web.
4. **Resemblyzer / GE2E d-vector** (256-d, LSTM) — smallest, simplest ops; strongest fallback for ort-web compat.

**Acceptance gate (all must hold):**
- ONNX loads in **`onnxruntime-web`** (verify: run under Node with `onnxruntime-web` WASM backend on a dummy `[1,16000]` input, or enumerate the model's ops against the ort-web op list). No unsupported op.
- int8-quantized size **≤ 6 MB**.
- e2e graph: input `waveform[1,N]` (dynamic N) → `embedding[1,D]`, **L2-normalized in-graph** (append a normalize node). Front-end (mel/fbank) baked in — the browser feeds raw PCM (mirrors the wake model's e2e export).
- **Separation** on `eval_encoder.py`: using the recorded "Suno Chotu" clips (`tools/wakeword/data/real/positives`, all same speaker) as the enrolled set, same-speaker held-out cosine is high (> ~0.55); against a handful of *different* speakers (record 2–3 colleagues' "Suno Chotu", or public VoxCeleb sample clips) cross-speaker cosine is clearly lower (margin ≥ ~0.15). Print the two distributions + a suggested `acceptThreshold`.

- [ ] **Step 1:** Write `export_encoder.py` for candidate #1: fetch/convert to ONNX, wrap in an `nn.Module` that does `features → encoder → F.normalize(emb, dim=-1)`, `torch.onnx.export` with dynamic axis on the time dim, then `onnxruntime.quantization.quantize_dynamic` → int8. Print op list + size.
- [ ] **Step 2:** Load the int8 ONNX under `onnxruntime-web` (Node WASM) on a `[1,16000]` dummy; confirm it runs and output shape is `[1,D]`. If it fails op-compat or > 6 MB, move to the next candidate and repeat Step 1.
- [ ] **Step 3:** Write `eval_encoder.py`: embed all recorded positives + a few different-speaker clips; compute same- vs cross-speaker cosine distributions; assert the margin gate; print suggested `acceptThreshold` (midpoint-ish, biased toward rejecting).
- [ ] **Step 4:** Copy the winning ONNX to `client/public/wake/speaker_encoder.onnx`. Write `README.md` recording: model name, `EMBED_DIM=D`, input/output, size, op notes, `acceptThreshold`.
- [ ] **Step 5:** Commit.

```bash
git add tools/speaker/ client/public/wake/speaker_encoder.onnx
git commit -m "feat(voice): speaker encoder ONNX for on-device biometric (P1 spike)"
```

**GATE:** If no candidate passes (op-compat or separation), STOP and report — P1 biometric is blocked on a browser-runnable encoder and the approach needs revisiting (e.g. server-side verify, or a different runtime). Do not build tasks 2–8 on a model that fails.

---

## Task 2: Restaurant schema — biometric flag + enrollments

**Files:**
- Modify: `server/src/models/Restaurant.js`
- Test: `server/src/models/__tests__/voiceEnrollments.test.mjs`

**Interfaces:**
- Produces: `restaurant.flags.posVoiceBiometric: Boolean` (default false); `restaurant.voiceEnrollments: [{ _id, label:String, staffId:ObjectId?, vector:[Number], dim:Number, enrolledAt:Date }]`.

- [ ] **Step 1: Write the failing test** — a Restaurant with a `voiceEnrollments` entry round-trips (vector + dim + label persist) and `flags.posVoiceBiometric` defaults false.

```js
// server/src/models/__tests__/voiceEnrollments.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import Restaurant from '../Restaurant.js';

test('voiceEnrollments + posVoiceBiometric flag round-trip', () => {
  const r = new Restaurant({ name: 'T', /* ...required fields... */ });
  assert.equal(r.flags.posVoiceBiometric, false);
  r.voiceEnrollments.push({ label: 'Owner', vector: [0.1, 0.2, 0.3], dim: 3, enrolledAt: new Date() });
  const e = r.voiceEnrollments[0];
  assert.equal(e.label, 'Owner');
  assert.deepEqual(e.vector, [0.1, 0.2, 0.3]);
  assert.equal(e.dim, 3);
});
```

- [ ] **Step 2:** Run → FAIL (`posVoiceBiometric`/`voiceEnrollments` undefined). `MONGOMS_ARCH=arm64 node --test server/src/models/__tests__/voiceEnrollments.test.mjs`
- [ ] **Step 3:** Add to `Restaurant.js`: under `flags` add `posVoiceBiometric: { type: Boolean, default: false }`; add top-level `voiceEnrollments: [{ label: String, staffId: { type: Schema.Types.ObjectId, ref: 'Staff' }, vector: [Number], dim: Number, enrolledAt: { type: Date, default: Date.now } }]`. (Additive; strict mode requires the field be declared — see the `posVoiceWakeWord` precedent.)
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit.

---

## Task 3: Enrollment endpoints (list / create / delete)

**Files:**
- Create: `server/src/controllers/voiceEnroll.controller.js`, `server/src/routes/voiceEnroll.routes.js`
- Modify: `server/src/app.js` (mount under `/restaurants/me/voice/enrollments`)
- Test: `server/src/controllers/__tests__/voiceEnroll.test.mjs`

**Interfaces:**
- Consumes: `requireOwnerOrManager` (from `auth.middleware.js`); `req.user.restaurantId`.
- Produces: `GET /restaurants/me/voice/enrollments` → `{ enrollments: [{ id, label, staffId, dim, enrolledAt }] }` (no vector in the list). `POST` body `{ label, staffId?, vector:[Number], dim }` → pushes, returns `{ id }`; validates `vector.length === dim` and `dim` matches the deployed `EMBED_DIM` (reject otherwise, 400). `DELETE /:id` → pulls it.

- [ ] **Step 1:** Write failing controller tests (supertest or direct controller call with mocked req/res): POST with mismatched `vector.length !== dim` → 400; POST valid → 201 `{id}`; GET omits `vector`; DELETE removes.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement controller + routes; mount in `app.js`. Enforce `vector.length === dim`, reject NaN/Inf, cap `dim ≤ 512` and `enrollments.length ≤ 20`.
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit.

---

## Task 4: Deliver biometric config to the client

**Files:**
- Modify: the `/restaurants/me` + getMe serializer (grep `posVoiceWakeWord` / `flags` in the restaurant response path — same place the wake flag surfaces).
- Modify: `client/src/pages/owner/voice/wakeConfig.js`
- Test: `client/src/pages/owner/voice/__tests__/wakeConfig.test.js`

**Interfaces:**
- Server ships `restaurant.flags.posVoiceBiometric` + `restaurant.voiceEnrollments` (WITH `vector` — the client must compare locally; never logged) on the payload GlobalVoiceMic already receives.
- Produces: `resolveWakeConfig(restaurant, env)` returns, in addition to today's fields, `biometric: { enabled, encoderUrl, enrollments, acceptThreshold }` where `enabled = !!flags.posVoiceBiometric && enrollments.length > 0 && !!encoderUrl`; `encoderUrl = env.VITE_SPEAKER_ENCODER_URL || '/wake/speaker_encoder.onnx'`; `acceptThreshold = Number(env.VITE_SPEAKER_ACCEPT) || <spike default>`.

- [ ] **Step 1:** Write failing tests: flag on + ≥1 enrollment + encoderUrl → `biometric.enabled === true`; flag on + zero enrollments → `false`; flag off → `false`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Extend `resolveWakeConfig`; add the serializer field. Keep `armed` (L1) independent of biometric.
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit.

---

## Task 5: Client speaker-embed module (load + cosine + bestMatch)

**Files:**
- Create: `client/src/pages/owner/voice/speakerEmbed.js`, `__tests__/speakerEmbed.test.js`

**Interfaces:**
- Consumes: encoder ONNX at `encoderUrl`; `onnxruntime-web` (same import/wasmPaths as `wakeWord.js`).
- Produces: `createEmbedder({ modelUrl, createSession? }) → { embed(float32) → Promise<Float32Array(D)>, get ready() }` (ready:false on load failure → caller falls back to L1). Pure: `cosine(a, b) → number` (dot product; inputs assumed unit-norm). `bestMatch(vec, enrollments, threshold) → { subjectId, label, score } | null` (argmax cosine; null if best < threshold — **drop-on-ambiguous**).

- [ ] **Step 1:** Write failing tests for the pure fns: `cosine` of identical unit vectors ≈ 1, orthogonal ≈ 0; `bestMatch` picks the highest and returns null below threshold; a tie/low case returns null.
- [ ] **Step 2:** Run → FAIL. `npx vitest run src/pages/owner/voice/__tests__/speakerEmbed.test.js` (node 22 per the toolchain note).
- [ ] **Step 3:** Implement `cosine`, `bestMatch`, and `createEmbedder` (mirror `wakeWord.js` session/WASM setup; `embed` builds `Tensor('float32', float32, [1, float32.length])`, runs, returns the output row).
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit.

---

## Task 6: Enrollment helpers (mean-normalize)

**Files:**
- Create: `client/src/pages/owner/voice/enrollVoice.js`, `__tests__/enrollVoice.test.js`

**Interfaces:**
- Produces: `meanNormalize(vectors: Float32Array[]) → Float32Array(D)` (elementwise mean then L2-normalize); `ENROLL_TARGET = 5`; `enrollmentComplete(count) → count >= ENROLL_TARGET`.

- [ ] **Step 1:** Write failing tests: mean of two unit vectors then normalized has norm ≈ 1; `enrollmentComplete(5) === true`, `(4) === false`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit.

---

## Task 7: Wire the L2 gate into the wake flow

**Files:**
- Modify: `client/src/pages/owner/voice/useSlingPosVoice.js`, `client/src/components/sling/GlobalVoiceMic.jsx`
- Test: `client/src/pages/owner/voice/__tests__/useSlingPosVoice.test.js`

**Interfaces:**
- Consumes: an injected optional prop `verifySpeaker(float32) → Promise<{subjectId,label}|null>` (undefined → biometric off → today's behavior). Built in `GlobalVoiceMic` from `resolveWakeConfig(...).biometric`: `const emb = createEmbedder({modelUrl: encoderUrl}); verifySpeaker = async (f32) => emb.ready ? bestMatch(await emb.embed(f32), enrollments, acceptThreshold) : SENTINEL_ALLOW`. If the embedder fails to load, `verifySpeaker` resolves to a sentinel meaning "not enforced" (fall back to L1) — never a hard block.
- Behavior in `onSpeechEnd`, only when a wake is detected/pending (the `requireWake` block, when `wakeHeard` OR probation would open a session): if `verifySpeaker` is set, call it on the utterance `float32`; if it returns `null` (no enrolled match) → **do not open the session, no earcon, drop** (drop-on-ambiguous). If it returns a subject → open + `setLockedSubject(subject)` + earcon as today. Follow-on utterances inside the open window are NOT re-verified in P1 (that's L3/P2) — the open window trusts the waking speaker.

- [ ] **Step 1:** Write failing tests (armed wake engine + injected `verifySpeaker`): (a) `verifySpeaker` returns a subject → wake opens, action fires, session awake; (b) returns `null` → posted/embedded but session does NOT open and no action fires (mirror the existing wake-gated test harness); (c) `verifySpeaker` undefined → today's behavior unchanged (existing tests still pass).
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Thread `verifySpeaker` through the hook; call it in the wake branch; expose `lockedSubject` on the hook return. Keep the L1 path identical when `verifySpeaker` is undefined.
- [ ] **Step 4:** Run → PASS (all prior voice tests still green).
- [ ] **Step 5:** Commit.

---

## Task 8: Owner self-enroll UI + API client

**Files:**
- Create: `client/src/api/voiceEnroll.js`, `client/src/components/sling/VoiceEnrollPanel.jsx`
- Modify: the voice settings surface where `posVoice` is toggled (mount the panel there).

**Interfaces:**
- Consumes: the enrollment endpoints (Task 3); `createEmbedder` (Task 5); `meanNormalize` (Task 6); a mic/VAD to capture 5 "Suno Chotu" clips (reuse the recorder capture pattern or a lightweight one-shot recorder — do NOT couple to the live wake mic).
- Produces: a panel showing enrolled voices (label + enrolledAt), an "Enroll my voice" flow (prompts "Say 'Suno Chotu'" ×5 with a progress indicator, embeds each, `meanNormalize`, POST), and per-entry delete. Real inline SVG icons, no emoji.

- [ ] **Step 1:** Write failing tests for `voiceEnroll.js` (mock axios): `saveEnrollment` POSTs `{label, vector, dim}`; `listEnrollments` GETs; `deleteEnrollment(id)` DELETEs the right path.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement `voiceEnroll.js`; build `VoiceEnrollPanel.jsx` (record→embed→mean→save loop, list, delete). Mount it in the voice settings.
- [ ] **Step 4:** Run → PASS. Manual: enroll owner voice on Sip & Kush, confirm an enrollment row appears.
- [ ] **Step 5:** Commit + push `sling-kds-voice`.

---

## Manual acceptance (after Task 8, on Sip & Kush)

1. Arm `flags.posVoiceBiometric` (`node src/scripts/enable-voice-biometric.js "Sip & Kush"`), enroll the owner voice (5× "Suno Chotu").
2. Owner says "Suno Chotu, table 4 ka order lo" → wakes + opens (matched).
3. A **different person** says "Suno Chotu …" → stays asleep, no earcon (dropped).
4. Delete the enrollment → biometric auto-disables (zero enrollments) → back to L1-only wake. No hard block ever.

## Self-Review checklist (run after drafting)
- Spec coverage: L2 biometric gate ✓ (Tasks 1,5,7), per-staff/owner voiceprints ✓ (2,3,8), on-device compare ✓ (5,7), drop-on-ambiguous ✓ (5,7), config delivery ✓ (4). **Deferred to later phases:** L3 speaker-lock (P2), TTS cache (P3), multi-staff UI + consent/delete privacy pass (P4) — Task 8 is owner-only self-enroll.
- Type consistency: `EMBED_DIM`/`D`, `vector`+`dim`, `acceptThreshold`, `verifySpeaker`, `bestMatch` names are used identically across tasks.
- Placeholder scan: the only non-code task is the spike (Task 1), intentionally — it produces the encoder asset + contract the rest depend on.
