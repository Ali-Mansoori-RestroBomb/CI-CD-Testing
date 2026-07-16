# Voice measurement harness (Phase A, manual)

Runs recorded WAV utterances through batch + streaming Sarvam and both intents,
printing latency (p50/p95 from end-of-speech), estimated ₹/utterance, and floor
item-resolution accuracy.

**This is throwaway measurement infra — not shipped, not in CI.**

## Prereqs
- `server/.env` has `SARVAM_API_KEY`.
- A folder of 16kHz mono WAV files. Name each file `<surface>__<expectedIntent>__<expectedItemOrBlank>.wav`, e.g.:
  - `kitchen__done__.wav`
  - `floor__add_item__cappuccino.wav`

## Run
```bash
cd server
node src/services/voice/harness/measure.mjs /path/to/wav/folder
```

Uses a small hard-coded demo menu; edit `DEMO_MENU` in `measure.mjs` to match your recordings.

## What to do with the output
Feed the transport summary (batch vs stream p50/p95 + ₹/utterance) and floor
item-resolution accuracy back into the parent spec: rewrite
`2026-07-14-sling-unified-voice-floor-kitchen-design.md` §3 (transport decision)
and §9 (cost model) from these real numbers, and give a go/no-go on streaming.
