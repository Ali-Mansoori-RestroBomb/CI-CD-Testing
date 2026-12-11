# KDS Voice (Hinglish) — built core + integration gaps

Deterministic, provider-independent voice cores for the Smart-KDS voice loop. Built and
unit-tested with **zero external dependencies**; the real-time/provider pieces are flagged
as gaps because they need API keys + a browser mic + the kitchen-noise ASR feasibility
spike from the spec (`docs/superpowers/specs/2026-06-28-sling-smart-kds-design.md`).

## Chosen provider stack (validated by listening tests)
- **STT (Hindi/Hinglish): Sarvam** — `providers/sarvam.js`, model `saaras:v3` + `mode=codemix`.
  Research showed generic APIs (Deepgram/OpenAI ~23–24% Hindi WER) are poor; Sarvam (~5%) and
  open AI4Bharat Indic Conformer (8.2%) lead. Key in `server/.env` as `SARVAM_API_KEY`.
- **TTS (callouts): Sarvam Bulbul** — `providers/sarvamTts.js`, model `bulbul:v3`. Self-hosted
  Piper Hindi mangles English dish names and the en+hi merge is choppy; Bulbul is genuinely
  code-mixed (Hinglish) in one pass. **Chosen voices (Mumbai-leaning): `rohan` (male, default),
  `priya` (female).** Config: `SARVAM_TTS_MODEL`, `SARVAM_TTS_SPEAKER`.
- **Offline fallback TTS: Piper** — `providers/piper.js` (+ `voices/` git-excluded). Free,
  CPU, on-server; English voice (`en_US-lessac`) for an offline/English-only mode.
- Smoke test (TTS→STT→grammar round-trip): `node --env-file=.env src/scripts/voice-roundtrip.js "ho gaya"`.

## Built + tested (this run)
- **`voiceProvider.js`** — the swappable ASR/TTS seam (`synthesize`, `transcribeStream`) +
  `createMockVoiceProvider` for keyless dev/test.
- **`callout.js`** — `buildCallout(order)` → spoken Hinglish next-item text
  (e.g. `"Next — 1 Americano aur 2 Cappuccino banao, table 4"`).  *(F3)*
- **`commandGrammar.js`** — `matchCommand(transcript)` → `done|next|repeat|hold|skip`
  from noisy Hinglish (`ho gaya`, `ban gaya`, `agla`, `ruko`, `chhod do`, …).  *(F4)*
- **`intentToAction.js`** — `intentToAction(intent, ctx)` → pure board-action descriptor.  *(F4)*
- **`voiceRouter.js`** — `routeUtterance(transcript)` → command vs wake-word
  (`"Sling, …"`) Ask-Sling question.  *(F5)*

## Integration gaps (need keys / browser / spike — NOT done unattended)
1. **Real ASR/TTS provider** — implement `voiceProvider.js` against Sarvam / Deepgram /
   ElevenLabs / Whisper. Requires API keys + the **kitchen-noise Hinglish feasibility
   spike** (compare providers on real audio) before committing one.
2. **WS voice gateway** — a `/kds/voice` socket endpoint that bridges the browser mic →
   provider `transcribeStream` → `routeUtterance` → (command) `intentToAction` dispatched to
   the existing order endpoints, or (question) the brain `ask` endpoint via `brainClient`
   (the same flow the dashboard "Ask your restaurant" bar uses) → `synthesize` callout back.
   Gate with VAD; always-listening only in Smart mode + voice sub-toggle.
3. **Browser client** — one-gesture mic grant at shift start, audio capture/stream, TTS
   playback (autoplay needs the gesture), push-to-talk fallback button.

The cores above are the hard, testable logic; the gaps are wiring + a vendor decision.
