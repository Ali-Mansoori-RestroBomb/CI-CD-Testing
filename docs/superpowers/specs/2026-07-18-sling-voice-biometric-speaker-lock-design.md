# Sling Voice — Speaker Biometric Wake + In-Session Speaker Lock + Cost Control

**Date:** 2026-07-18
**Branch:** `sling-kds-voice`
**Pilot store:** Sip & Kush only
**Status:** Design approved (brainstorming) — ready for implementation plan
**Builds on:** `2026-07-17-sling-voice-ondevice-wakeword-design.md` (Slice A: on-device wake-gating)

## Context

Slice A gave us an on-device "Suno Chotu" wake model so ambient audio no longer streams to
Sarvam STT. Live testing on Sip & Kush surfaced the real requirements beyond "wake locally":

1. **Biometric, per-staff.** It must respond only to **enrolled staff voices** — every staff
   member enrolls their own voiceprint, added/removed **without retraining** the model. A
   stranger, a customer, or the TV saying "Suno Chotu" must **not** wake it.
2. **In-session speaker lock.** Once a staff member wakes it, if *anyone else* speaks during the
   open window, those words must be **ignored** — only the person who woke it is obeyed.
3. **Fast.** All gating must be effectively instant; the only acceptable latency is the existing
   command-STT round trip.
4. **Cheap.** Sarvam is billing real money. Over Apr 19–Jul 17 2026: **₹42.82 total — 51.4%
   Bulbul v3 (TTS), 48.5% Saaras v3 (STT).** In the broken send-everything fallback, *every TV
   line and bystander* was being transcribed, so STT cost scales with ambient life in the room,
   not with real usage. Both STT and TTS spend must be attacked.
5. **No quality regression (first-class requirement).** None of the cost/lock measures may
   degrade the experience: the assistant must still wake reliably, respond in the same
   high-quality Hinglish voice, never chop the real speaker mid-conversation, and stay snappy.

### Baseline that also gets fixed here

Slice A's wake model is an **overfit baseline** (2 synthetic Piper voices, synthetic negatives).
It does not generalize to real staff voices, Bluetooth-earphone audio paths, or real TV noise.
This spec retrains it on **real, multi-speaker, real-noise** data as Layer 1.

## Goals

- Wake **only** for enrolled staff saying "Suno Chotu" (biometric gate), fully on-device.
- During the open window, forward **only** the waking speaker's utterances (speaker lock).
- Cut STT cost to **authorized commands only**; cut TTS cost via a **cached common-phrase** set.
- Per-staff enrollment with **zero model retraining** to add/remove a person.
- Preserve wake reliability and voice quality — measurably no worse than today's good path.

## Non-Goals (deferred)

- **On-device STT** (whisper-tiny/Moonshine) — Hinglish accuracy on tiny models is poor today;
  the gates already cut STT to real commands, which is ~90% of the win. Revisit later.
- **Streaming STT** latency cut (Slice B in the wake spec).
- **Anti-replay / liveness** — a *recording* of a staff voice would pass Layer 2/3. Out of scope
  for the pilot; flagged as a known limitation.
- Native / print-agent-android wake.
- Text-independent "who is speaking" analytics beyond the accept/reject gate.

## Architecture — four on-device gates, cloud only for the one authorized command

Everything runs **on-device (₹0, tens of ms)** except transcription of an utterance that has
already passed the gates. Each layer drops audio **before** it can incur cost.

```
 mic (VAD segments)
   │
   ▼
[L1] Wake detector (speaker-independent, ONNX)  ── "Suno Chotu" heard? ──no──▶ drop (₹0)
   │ yes
   ▼
[L2] Biometric gate (speaker embedding of wake clip)
   │   match an ENROLLED staff voiceprint? ──no──▶ stay asleep (₹0)   ← stranger / TV / customer
   │ yes → open session, LOCK to that staff's voiceprint + play earcon
   ▼
 (attention window open ~30s; VAD keeps segmenting)
   ▼
[L3] Speaker lock (embedding of each in-window utterance)
   │   matches the LOCKED voiceprint? ──no/ambiguous-not-continuous──▶ drop (₹0)  ← bystander/TV
   │ yes
   ▼
[L4] Command STT (Sarvam Saaras)  ← the ONLY cloud STT cost
   │
   ▼
 grammar → action → (response)
                     └─[TTS] cached common phrase → bundled clip (₹0)  | live Bulbul only if dynamic
```

### Layer 1 — Wake detector (retrained, speaker-independent)

The existing `suno_chotu.onnx` retrained to **generalize across voices**, because per-staff
identity is now Layer 2's job — Layer 1 just needs to reliably fire on the *phrase* from anyone.

- **Data (real, via the Recorder below):** positives = many staff saying "Suno Chotu" (normal,
  soft/whispered, and over **Bluetooth earphones**); negatives = **real TV/ambient** from the
  pilot room + hard near-misses ("suno", "chotu", "sonu", "chhodo") + Slice A's synthetic set
  kept only for extra voice diversity.
- **Honest eval:** hold out **real** positives and **real** negatives (not same-distribution) —
  fixes the baseline's fake "perfect" metrics. Tune threshold against the pilot's TV noise.
- Same DS-CNN + ONNX-safe mel front-end (`mel_conv.py`) already proven to run in
  `onnxruntime-web` (verified in-browser: loads, correct I/O, inference runs).

### Layer 2 — Biometric gate (text-dependent, per-staff)

A compact **speaker-embedding model** runs on the wake clip → a voiceprint vector, compared
(cosine) against the restaurant's **enrolled staff voiceprints**. Because it is always the same
phrase, this is **text-dependent** verification — the accurate, easy kind.

- **Model = pretrained, not hand-trained.** A compact speaker encoder (ECAPA-TDNN / WeSpeaker
  class), **int8-quantized to ~5–6 MB**, exported to ONNX and verified op-compatible with
  `onnxruntime-web` (same runtime the wake model uses). Training our own needs VoxCeleb-scale
  data — explicitly rejected.
- **Enrollment = mean of a few embeddings** per staff (from ~5 "Suno Chotu" recordings).
- **On-device compare.** The restaurant's enrolled voiceprints (small vectors) are delivered
  with the voice config; the client embeds the wake clip locally and compares locally — nothing
  leaves the device before a verified wake. Voiceprints are non-reversible embeddings, never raw
  audio.
- Match → open session, **lock** to the matched staff's voiceprint, play the earcon. No match →
  stay asleep silently (no earcon, so a stranger/TV gets no feedback).

### Layer 3 — In-session speaker lock (text-independent, quality-guarded)

For **each** VAD utterance inside the open window, embed it on-device and compare to the
**locked** voiceprint. This is *text-independent* (varied command phrases) — the hard part —
so quality is protected by **hysteresis + temporal continuity**, not a single hard threshold:

- **Two thresholds:** `ACCEPT_HI` (clearly the locked speaker) and `REJECT_LO` (clearly not).
- **Continuity:** once the locked speaker is confirmed in the session, subsequent utterances
  within a short continuity window are accepted down to a **relaxed** threshold — so noise dips
  or a clipped word never chop the real speaker mid-conversation.
- **Drop-on-ambiguous** (user's choice) applies to the genuinely-uncertain **non-continuous**
  case — i.e. a voice that isn't clearly the locked speaker and isn't riding their continuity.
  Bystanders, other staff, and TV are dropped locally; the real speaker flows.
- Because the window stays open ~30 s, a rare mis-drop of the real speaker costs one repeat —
  acceptable and cost-safe, and continuity makes it rare.

### Layer 4 — Command STT (minimized)

Only utterances that pass L1–L3 reach Sarvam Saaras. That is *only the locked staff member's
actual commands* — no ambient, no TV, no bystanders. STT spend now scales with real usage.

### TTS cost control (the 51% line) — quality-preserving

- **Cache the common phrases.** Pre-render the ~30 frequent, fully-static confirmations
  ("table khol diya", "add kiya", "settle done", "cancel kiya", …) **once with Bulbul**, bundle
  the audio, play from cache forever → ₹0 marginal, **identical voice** (user cannot tell).
- **Earcons** only for *redundant* acks, never for informative speech.
- **Live Bulbul** stays for anything **dynamic** (numbers, item names, amounts) so responses are
  never choppy — quality preserved on exactly the content that needs it.
- Existing `ttsCache` in `slingSpeaker.js` is the hook; add a **bundled static phrase map**
  checked before any network TTS.

## The Recorder (dual-purpose capture tool)

A small **local capture server** (`tools/wakeword/record-server.mjs`) serving a browser page
that records through **whichever mic is selected** (so it captures the real Bluetooth + browser
audio path) and writes 16 kHz mono WAVs **directly** into the training/enrollment data dirs — no
download shuffling.

- **Wake positives:** prompts "Say 'Suno Chotu'" → ~40 one-second clips per staff, passes for
  laptop mic, BT earphones, TV-on, varied distance/volume, and **whisper/soft**.
- **Hard negatives:** "suno" / "chotu" / "sonu" / "chhodo" alone.
- **Ambient negatives:** one-tap "record 30 s of the room (TV/talk)" → auto-sliced into 1 s
  windows.
- **Enrollment:** the same per-staff "Suno Chotu" clips are that staff's voiceprint source — one
  capture feeds both Layer 1 (wake training) and Layer 2 (enrollment embedding).
- Writes exactly the 16 kHz mono 1 s window the model + encoder expect (auto-centered on energy).

The production **enrollment UI** (below) reuses the same in-browser capture logic; the
record-server is the offline data-collection variant.

## Data model

- **`Staff` (server):** add `voiceprint` — `{ vector: [Number], dim, model, phrase: 'suno chotu',
  enrolledAt, sampleCount }`. Null until enrolled. Biometric data → see Privacy.
- **Restaurant voice config payload:** include the restaurant's enrolled staff voiceprints
  (vectors + staffId) so the client can match + lock on-device. Gated by the existing
  `posVoiceWakeWord` flag (now a declared `flags` field — see "Bugs fixed en route").
- No new model schema for the wake/encoder assets — they are static bundled files.

## Enrollment flow + UI

- **Settings → Voice → Enroll voice** (per staff, self or owner-assisted): record 5× "Suno
  Chotu" (in the staff's real conditions — their earphones, some noise) → client computes the
  embedding locally → `POST` the **vector** (not audio) to store on the Staff record.
- **Consent step** before first capture (see Privacy). **Delete my voiceprint** control.
- **Re-enroll** overwrites. Removing a staff or clearing the voiceprint immediately stops that
  voice from waking it — no retrain.

## Thresholds & quality guardrails (summary)

| Gate | Type | Default on uncertainty | Quality guard |
|------|------|------------------------|---------------|
| L1 wake | acoustic | n/a (tuned FA/hr) | retrained on real data → reliable fire |
| L2 biometric | text-dependent | reject (stay asleep) | same-phrase → accurate; realistic enrollment |
| L3 speaker-lock | text-independent | **drop** (cost-safe) | hysteresis + continuity → never chops real speaker |
| TTS | — | — | Bulbul-rendered cache (same voice); live for dynamic |

All thresholds tuned on **held-out real** data from the pilot, not synthetic.

## Privacy & consent (biometric data)

- Voiceprints are **biometric personal data**. Require an explicit **consent** step at
  enrollment, store only the **embedding** (never raw enrollment audio on the server), and
  provide **delete**. Document retention. Flag for a proper policy pass before any store beyond
  the pilot.
- On-device matching keeps raw audio on the device; only non-reversible vectors are stored.

## Cost model (expected effect)

- **STT (Saaras):** from "every ambient/TV utterance" → "only the locked staff member's
  commands." Large reduction; scales with real usage.
- **TTS (Bulbul):** the frequent static set → ₹0 marginal (cached); live Bulbul only for the
  dynamic tail. Targets a big cut in the 51% line.
- **Wake / biometric / speaker-lock:** all on-device → ₹0.

## Latency

- L1 continuous (~128 ms frames, fires within ~200 ms of phrase end).
- L2 one embedding on the wake clip (~20–50 ms) + cosine compares (negligible).
- L3 one embedding per in-window utterance (~20–50 ms) before the send decision.
- L4 unchanged cloud STT. Net added latency is imperceptible.

## Testing

1. **L1 offline gate** — held-out **real** false-reject + false-accepts/hour report; model +
   report are the deliverable/acceptance.
2. **L2 verification** — enrolled-vs-impostor accept/reject on held-out real clips (EER-style),
   incl. TV/BT conditions.
3. **L3 speaker-lock** — locked-speaker continuity (real speaker never dropped across a
   multi-command session) vs bystander/TV rejection; pure unit tests for the hysteresis/
   continuity decision function.
4. **TTS cache** — common phrase resolves to the bundled clip (no network), dynamic phrase hits
   live Bulbul; unit test the static-map lookup.
5. **Data-model / enrollment** — voiceprint store/read/delete; config payload carries voiceprints
   only when flag on.
6. **Live on Sip & Kush** — enrolled staff wakes it over BT with TV on; a second person / the TV
   during the window is ignored (no POST); a non-enrolled voice never wakes it; network tab shows
   STT only on the locked speaker's commands; measure real false-wakes + false-drops over a
   shift.

## Bugs fixed en route (already applied on branch)

- `flags.posVoiceWakeWord` was **never declared** in the `Restaurant` schema → Mongoose strict
  mode silently dropped every write, so the wake flag could not persist and the client stayed in
  send-everything fallback. **Fixed:** declared the field; re-armed Sip & Kush; restarted the
  server so the live schema serializes it. Added a positive `[sling-voice] wake mode:` log to
  disambiguate armed vs fallback.

## Files (anticipated — detailed in the plan)

**Training/data (new/modify):** `tools/wakeword/record-server.mjs` + `record.html` (recorder);
`tools/wakeword/` config/data-gen/train/eval/export extended for real data + speaker-independent
target; new `tools/speaker/` (export + quantize the pretrained speaker encoder to ONNX, verify
`onnxruntime-web` ops, enrollment/verify eval).

**Assets:** `client/public/wake/suno_chotu.onnx` (retrained), `client/public/wake/speaker.onnx`
(quantized encoder), `client/public/tts/*.mp3|wav` (cached common phrases).

**Client (new):** `voice/speakerVerify.js` (embed + match), `voice/speakerLock.js` (pure
hysteresis/continuity decision), TTS static-phrase map.
**Client (modify):** `useSlingPosVoice.js` (L2 gate on wake, L3 gate per utterance),
`slingSpeaker.js` (locked-voiceprint session state + cached-TTS lookup), enrollment UI in
Settings, restaurant voice-config consumption.

**Server (modify):** `Staff` model (`voiceprint`), enrollment endpoints (store/delete vector),
voice-config payload (enrolled voiceprints when flag on).

## Phasing (each independently testable)

- **P0 — Recorder + real-data wake retrain (Layer 1).** Unblocks everything; also improves the
  current shipped wake model. (Recorder is needed under every path.)
- **P1 — Speaker encoder to ONNX + on-device verify (Layer 2 biometric gate)** + Staff voiceprint
  schema + enrollment (owner self-enroll first).
- **P2 — In-session speaker lock (Layer 3)** with hysteresis/continuity.
- **P3 — TTS cached common-phrase set + earcon policy.**
- **P4 — Multi-staff enrollment UI + consent/delete + privacy pass.**

---

## Addendum (2026-07-18) — Addressing model, Command-vs-Assist gates, Menu Q&A

Field-test on Fast POS (Sip & Kush, 2-person waiter+guest) + VoiceMiss log surfaced that the
current **22s open attention window captures guest-directed speech as commands**, and that
biometric alone cannot fix it (the waiter talking to the guest is still the waiter's voice).
Decisions locked here; they slot into the phases below.

### A. Addressing = per-command wake (drop the open window)

- **Every command must be wake-addressed.** "Chotu, do cappuccino add kar do" executes; plain
  speech with no wake ("sir aur kuch?") is **ignored** — never executed. Replaces the 22s
  rolling window that leaked guest-chat.
- **One exception — reply window.** When *Sling itself* just asked (variant "Half ya Full?",
  settle "confirm?"), the next utterance is taken as the answer within a short (~8s) window; no
  wake needed, because the addressee is unambiguous.
- Rationale: matches Alexa/Siri (wake every command) — the only reliable addressee signal.
  Precision over convenience, because a mis-fired command **writes** (corrupts a bill).

### B. Two gates by risk — strict Commands vs liberal opt-in Assist

| | Command ("add", "settle") | Assist answer (guest question) |
|---|---|---|
| Effect | **Writes** — wrong = corrupt bill | **Only whispers to the captain's ear** — writes nothing |
| Gate | **Strict:** wake + biometric + grammar | **Liberal:** any menu-question while assist-mode is on |

- Because an assist answer only informs the captain (worst case: an unneeded whisper, zero
  harm), we do **not** need to resolve "is the guest addressing me or Sling." Assist is
  **opt-in per interaction** ("Chotu, help me here" / toggle), **time-boxed**, guest audio
  **transcribe-and-discard, never stored, consent-gated** (§8 / DPDP).
- In assist-mode, question-shaped menu speech ("sabse special kya hai", "spicy mein kya hai",
  "isme kya aayega") → Sling speaks the answer **to the captain's earpiece only**. Captain can
  also ask directly anytime: "Chotu, isme kya hai" (command-mode question).

### C. Menu Q&A = deterministic-first, LLM only for the tail

- **Most menu questions need NO LLM** (menu is a small structured table): item description
  lookup ("isme kya hai"), spice/tag filter ("spicy kya hai"), featured/top-seller ("special
  kya hai") → **₹0, instant.** Reserve the LLM for genuinely open questions ("kuch light
  suggest karo"). Same deterministic-first principle as the command grammar.
- **Provider is already agnostic + item-safe.** `server/src/services/voice/llmFallback.js`:
  `OPENAI_API_KEY` → **gpt-4o-mini**, else `ANTHROPIC/CLAUDE_API_KEY` → **claude-haiku-4-5**
  (override via `VOICE_LLM_OPENAI_MODEL` / `VOICE_LLM_ANTHROPIC_MODEL`). Returns strict JSON
  validated against real `itemId`s — **cannot invent a menu item.** "Need OpenAI" = set the key.
- **Reuse existing RAG** — the brain's menu-RAG / customer-PWA menu search. Do not build a
  parallel search on a different model.
- **Cost reality:** the LLM is fractions of a paisa and only on the tail; the real cost is
  **STT on guest audio** (assist-mode transcribes the guest) — hence assist is opt-in +
  time-boxed. TTS answers cached; earcons where a word suffices.

### Phase slotting (extends the P0–P4 list above)

- **P1 (current)** — biometric wake gate + enrollment. *In progress; Task-1 spike done
  (browser-feasible), blocked on faithful front-end + a real second-speaker clip.*
- **P2** — in-session speaker lock. **Now also carries the addressing change (A):** per-command
  wake, drop the 22s window, keep the reply-window. (Speaker-lock + per-command wake are the
  same "who is Sling obeying right now" concern.)
- **P3** — TTS cached phrases + earcons.
- **P4** — multi-staff enrollment UI + consent/delete + privacy.
- **P5 (new)** — Menu Q&A: deterministic menu-index answers + `ask` → brain menu-RAG, spoken to
  the captain. Wires the existing `question` route + `onQuestion` on Fast POS.
- **P6 (new)** — Conversation-assist mode (B): opt-in, time-boxed, guest-question → ear-whisper,
  consent + transcribe-and-discard. Depends on P5 (the Q&A engine) + P1/P2 (the voice/speaker gates).
