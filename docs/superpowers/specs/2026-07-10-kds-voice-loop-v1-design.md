# KDS Voice Loop v1 + Cook-Next Queue Visualization — Design

**Date:** 2026-07-10
**Status:** Approved design, pre-implementation
**Branch:** `KDS-Reemerged`
**Builds on:** the Smart-KDS spec (`2026-06-28-sling-smart-kds-design.md` §7, §12.9), the built
voice cores (`server/src/services/voice/*`), and the chosen providers (Sarvam STT `saaras:v3`;
Sarvam Bulbul TTS `bulbul:v3`, voices `rohan`/`priya`).

## 1. Overview & scope

Wire the already-built voice cores into a **working, always-on, hands-free loop** on the KDS,
and make the **cook-next sequence visible on the board** (a clear "MAKE NEXT" + numbered queue)
so the screen shows what the voice calls out.

**v1 does:**
- **Callouts** — the board speaks the next item (Bulbul TTS).
- **Hands-free commands** — always-on mic; the cook says `ho gaya / next / ruko / skip` and the
  board advances/holds the current order.
- **Cook-Next queue on screen** — rank-1 card flagged MAKE NEXT, the rest numbered `#2, #3…`.

**v1 does NOT** (out of scope, later): wake-word "Ask Sling" open Q&A → brain, WebSocket audio
streaming, per-station voice, and multi-device speaker selection.

## 2. Architecture

No WebSocket. Browser-side VAD produces **discrete utterances**, and Sarvam STT is a **batch**
API, so plain REST fits:

```
Browser (KDS tablet)                         Server                         Sarvam
─────────────────────                        ──────                         ──────
mic → always-on VAD ──utterance WAV──▶ POST /kds/voice/utterance ──▶ STT (saaras:v3)
                                          matchCommand → apply to                │
   ◀──{transcript,intent,applied}──────  current order (status path)  ◀─transcript
plan cook-next changes ──orderId──────▶ POST /kds/voice/callout ─────▶ TTS (bulbul:v3)
   ◀──{text, audio}──── play audio ───   buildCallout + synthesize    ◀─audio(b64)
```

The board already updates via `useKdsPlan` (socket refetch + poll); voice rides alongside it.

## 3. Cook-Next queue visualization (board)

- **Extend `computeCookNext`** (`server/src/services/kitchen/cookNext.js`) to return an ordered
  `sequence: string[]` (active order ids, most-urgent first) and per-order `rank` (1-based).
- **`buildKdsPlan`** adds `queueRank` to each ticket in Smart mode (additive; Simple mode unchanged).
- **Client** — `KdsTicket` renders: rank 1 → the existing **MAKE NEXT** badge (kept); rank ≥ 2 →
  a small **`#N`** queue chip. The primary lane's tickets sort by `queueRank` so the cook reads the
  make-order top-to-bottom. This is the same order the callout speaks (rank 1).

## 4. Server endpoints

New router `server/src/routes/kdsVoice.routes.js` mounted under `/restaurants/:restaurantId/kds/voice`,
gated by `requireKitchen` + `requireActivePlan` + smart-mode + `settings.kds.voice.enabled`
(403 otherwise). Controller `server/src/controllers/kdsVoice.controller.js`.

- **`POST /kds/voice/utterance`** — `multipart/form-data`: `file` (audio WAV) + `currentOrderId`.
  1. Transcribe via the Sarvam STT provider (injected — see Testing).
  2. `routeUtterance(transcript)` → command / question / unknown. v1 handles **command** only.
  3. `intentToAction(intent, { currentOrderId })` → descriptor. For `mark_ready` / `hold`, call the
     existing order-status update (`received→preparing→ready` per `getNextStatus`), scoped to
     `currentOrderId`; `callout_next` / `skip` are no-ops server-side (the client re-fetches).
  4. Return `{ transcript, kind, intent, action, applied: boolean }`.
- **`POST /kds/voice/callout`** — JSON `{ orderId }`. Load the order, `buildCallout(order)`, synth
  via Sarvam Bulbul (speaker from `settings.kds.voice.speaker`), return `{ text, audio }`
  (base64 WAV). Tenant-scoped; 404 if the order isn't active for this restaurant.

## 5. Client voice module

`client/src/pages/kitchen/voice/useKdsVoice.js` — a hook used by `KitchenDisplay` when
`settings.kds.voice.enabled` + Smart mode:
- **Mic grant** — one user gesture at shift start (a "Start voice" button) → `getUserMedia`.
- **Always-on VAD** — `@ricky0123/vad-web` (Silero VAD in-browser, ONNX; **new client dep**) emits an
  utterance (Float32 PCM) on each speech segment → encode WAV → `POST /utterance` with the current
  `nextOrderId`.
- **Callouts** — watch `plan` cook-next `nextOrderId`; on change → `POST /callout` → play the returned
  audio via an `<audio>`/WebAudio element (playback allowed after the initial gesture).
- **UI affordances** (in `KitchenDisplay`) — a **mute/unmute** toggle, a **"listening…"** pulse, and a
  small **"heard: '…'"** line showing the last transcript so the cook sees what was caught.
- Returns `{ voiceOn, muted, lastHeard, toggleMute, start }`.

## 6. Settings

`Restaurant.settings.kds.voice` (new subdoc): `{ enabled: false, speaker: 'rohan' }`
(`'rohan' | 'priya'`). Voice affordances render only when `settings.kds.mode === 'smart'` **and**
`voice.enabled`; the two server endpoints enforce the same gate (403 otherwise).

**Stage-1 known limitation:** the callout uses **one global TTS voice** (`SARVAM_TTS_SPEAKER`,
default `rohan`). The per-restaurant `settings.kds.voice.speaker` field is stored/validated but
**not yet read** by `postCallout` — wiring it (pass the speaker per synth call) is a small fast
follow, tracked here so the stored setting isn't mistaken for active.

## 7. Safety & cost (always-on)

- Browser VAD drops silence/noise → only real speech bursts hit Sarvam.
- The command grammar's **negation guard** blocks bad mutations (`not ready` ≠ done); non-command
  utterances are **no-ops** (transcribed, ignored).
- `mark_ready` / `hold` act **only** on the current cook-next order (`currentOrderId`) — a stray word
  can't mutate an arbitrary ticket.
- **Mute** stops all capture; mic-denied or a Sarvam error **silently falls back to tap** — the board
  never breaks.
- Cost note: always-on = one STT call per speech burst. v1 accepts this; a per-restaurant daily voice
  cap is a fast follow if needed (not built in v1).

## 8. Error handling

- Mic permission denied → voice stays off, board fully usable by tap.
- Sarvam STT error / timeout → drop that utterance, keep listening.
- Sarvam TTS error → skip the callout (board still shows MAKE NEXT visually).
- `/utterance` for a `currentOrderId` that's no longer active → `applied: false`, client refetches.

## 9. Testing

- **Server:** `kdsVoice.controller` tested with **injected mock STT/TTS providers** (no network) —
  utterance→command→applied, callout→audio, gating (403 when voice off / not smart), tenant scope.
- **Cook-Next queue:** `computeCookNext` sequence/rank + `buildKdsPlan` `queueRank` (pure, unit).
- **Client:** `useKdsVoice` tested with mocked `fetch` + a **fake VAD event** (inject an utterance) —
  asserts POST shape + dispatch/refetch; `KdsTicket` renders MAKE NEXT vs `#N` chip.
- Grammar/router/callout/providers already covered (42 voice tests).

## 10. Out of scope for this stage

WebSocket streaming, offline Piper fallback in the live loop, and the daily voice-cost cap.
The larger conversational-expediter capabilities are **not dropped — they are later phases**
(§11), because they depend on a kitchen state/memory model that does not exist yet.

## 11. Phased roadmap (agreed)

This spec/plan is **Stage 1 only** — the reusable voice plumbing everything else rides on. The
full vision is a *conversational expediter with memory*, built in phases:

- **Stage 1 — Voice plumbing (this doc):** callouts + always-on hands-free `done/next` + the
  cook-next queue on cards. Proves the STT/TTS/grammar/dispatch chain end-to-end.
- **Stage 2 — Kitchen state model + memory:** stations config; per-station live "what's cooking
  / free" state; remembered assignments + timing. *Prerequisite: order items don't carry a
  station today (only coursed `waveProgress` does) — this stage adds the station-level state.*
- **Stage 3 — Conversational expediter:** Sling proactively asks **"ye ho gaya kya? kitna time?"**,
  parses the cook's answer (haan/nahi + duration) to keep the memory fresh (no stove sensors, so
  the conversation *is* the state feed); dispatches the next item **to the free station/cook** by
  voice instead of one linear order at a time.

Each stage ships working software on its own; Stage 1 is the foundation the other two extend.
