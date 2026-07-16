#!/usr/bin/env bash
#
# Phase A voice-sample recorder (macOS). Records a curated set of Hinglish
# utterances as 16kHz mono WAVs, named the way measure.mjs expects:
#   <surface>__<intent>__<expectedItem>[__<freeLabel>].wav
# Anything after the 3rd `__` segment is ignored by the harness (lets you take
# multiple variants of the same item without name collisions).
#
# Usage:  bash record-samples.sh [output-dir] [audio-device-index]
#   output-dir     default ./voice-samples
#   audio-device   default 0  (MacBook Pro Microphone; run the ffmpeg -list_devices
#                              command in the README to find yours)
#
# Compatible with macOS's stock bash 3.2 (no namerefs). First run triggers a
# macOS microphone-permission prompt for your terminal — allow it, then re-run.
# Each clip records for 4 seconds after you press Enter.

set -uo pipefail

OUT="${1:-./voice-samples}"
DEV="${2:-0}"
DUR="${REC_SECONDS:-4}"
mkdir -p "$OUT"

# filename (without .wav)                     | what to say
UTTERANCES=(
  "kitchen__done__x__hogaya|ho gaya"
  "kitchen__done__x__bangaya|ban gaya"
  "kitchen__next__x__agla|agla"
  "kitchen__hold__x__ruko|ruko"
  "floor__add_item__cappuccino|do cappuccino"
  "floor__add_item__cappuccino__slow|ek cappuccino"
  "floor__add_item__veg pizza|do veg pizza"
  "floor__add_item__masala chai|teen masala chai"
  "floor__add_item__cold coffee|ek cold coffee"
  "floor__add_item__samosa|do samosa"
  "floor__query_total__x|total kitna hua"
  "floor__punch__x|punch karo"
)

# --- Noisy pass: same key phrases, recorded with REAL background noise on. ---
# Before this pass, turn on floor-like noise: a fan, exhaust, or play café/
# restaurant ambience on your phone near the mic; speak a little faster/further.
# These `__noisy` files measure accuracy under real conditions, not a quiet room.
NOISY_UTTERANCES=(
  "kitchen__done__x__noisy|ho gaya"
  "floor__add_item__cappuccino__noisy|do cappuccino"
  "floor__add_item__masala chai__noisy|teen masala chai"
  "floor__add_item__cold coffee__noisy|ek cold coffee"
  "floor__punch__x__noisy|punch karo"
)

# record_set <entry> [<entry> ...]  — entries passed as positional args (bash 3.2 safe)
record_set() {
  total=$#
  i=1
  for entry in "$@"; do
    name="${entry%%|*}"
    say="${entry#*|}"
    printf '[%2d/%d] SAY: "%s"\n' "$i" "$total" "$say"
    read -r -p "        Press Enter to record ${DUR}s... " _ </dev/tty
    # -nostdin so ffmpeg does NOT consume the terminal (otherwise it eats the
    # next Enter and the loop skips ahead).
    ffmpeg -nostdin -hide_banner -loglevel error -y \
      -f avfoundation -i ":${DEV}" -t "$DUR" -ar 16000 -ac 1 \
      "$OUT/${name}.wav"
    if [ -f "$OUT/${name}.wav" ]; then
      echo "        saved ${name}.wav"
    else
      echo "        !! nothing saved — check mic permission / device index"
    fi
    echo
    i=$((i+1))
  done
}

echo "Recording to: $OUT   |   device index: $DEV   |   ${DUR}s per clip"
echo "Tip: speak clearly right after you press Enter. Ctrl-C to stop anytime."
echo
echo "### CLEAN PASS (quiet room) ###"
record_set "${UTTERANCES[@]}"

echo "### NOISY PASS ###"
echo "Turn on background noise now (fan / exhaust / café ambience on your phone),"
echo "then continue. These measure accuracy under real floor conditions."
read -r -p "Press Enter when the noise is on... " _ </dev/tty
record_set "${NOISY_UTTERANCES[@]}"

TOTAL=$((${#UTTERANCES[@]} + ${#NOISY_UTTERANCES[@]}))
echo "Done. ${TOTAL} clips in $OUT"
echo
echo "Optional — add controlled synthetic-noise variants (no noisy room needed):"
echo "  bash src/services/voice/harness/make-noisy.sh \"$OUT\""
echo
echo "Then run the measurement:"
echo "  node --env-file=.env src/services/voice/harness/measure.mjs \"$OUT\""
