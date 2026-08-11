# Voice measurement harness (Phase A, manual)

Runs recorded WAV utterances through batch + streaming Sarvam and both intents,
printing latency (p50/p95 from end-of-speech), estimated ₹/utterance, and floor
item-resolution accuracy.

**This is throwaway measurement infra — not shipped, not in CI.**

## Prereqs
- `server/.env` has `SARVAM_API_KEY` (already copied into this worktree).
- macOS with `ffmpeg` (for recording): `brew install ffmpeg`.
- Node 22+ (for `--env-file`, so the harness reads the key).

## Step 1 — record real voice (macOS)

Find your mic's device index:
```bash
ffmpeg -f avfoundation -list_devices true -i "" 2>&1 | grep -A5 "audio devices"
```
Then record the curated set (press Enter before each clip, speak for ~4s):
```bash
cd server
bash src/services/voice/harness/record-samples.sh ./voice-samples 0
```
`0` is the device index. The FIRST run triggers a macOS mic-permission prompt for
your terminal — allow it, then re-run. Clips land in `./voice-samples`, named the
way the harness expects. Edit the `UTTERANCES` list in the script to add more.

## Step 2 — run the measurement

```bash
cd server
node --env-file=.env src/services/voice/harness/measure.mjs ./voice-samples
```

Prints, per clip, the batch + streaming transcript and latency, then a summary:
transport p50/p95 latency + estimated ₹/utterance, and floor item-resolution
accuracy (hit / miss / wrong).

## File naming (if recording your own)
`<surface>__<intent>__<expectedItem>[__<freeLabel>].wav` — segments split on `__`.
Anything after the 3rd segment is ignored (lets you take multiple variants of the
same item). Examples: `kitchen__done__x.wav`, `floor__add_item__cappuccino.wav`.

The harness uses a small hard-coded `DEMO_MENU`; edit it in `measure.mjs` to match
your recordings' item names.

## What to do with the output

## What to do with the output
Feed the transport summary (batch vs stream p50/p95 + ₹/utterance) and floor
item-resolution accuracy back into the parent spec: rewrite
`2026-07-14-sling-unified-voice-floor-kitchen-design.md` §3 (transport decision)
and §9 (cost model) from these real numbers, and give a go/no-go on streaming.
