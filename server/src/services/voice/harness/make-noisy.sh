#!/usr/bin/env bash
#
# Generate controlled synthetic-noise variants of clean voice clips, so you get a
# repeatable STT-degradation curve WITHOUT needing a noisy room. Mixes shaped
# pink noise (band-limited toward the vocal range to loosely mimic room babble)
# onto each clean clip at two levels: light and heavy.
#
# Usage:  bash make-noisy.sh [dir]     (default ./voice-samples)
#
# For each `X.wav` that has no noise label yet, writes:
#   X__synth-light.wav   (subtle background)
#   X__synth-heavy.wav   (loud floor)
# The harness ignores the 4th+ `__` segment, so item/intent scoring is unchanged.
# Re-runnable: files already carrying `__noisy`/`__synth-` are skipped.

set -euo pipefail

DIR="${1:-./voice-samples}"
[ -d "$DIR" ] || { echo "No such dir: $DIR"; exit 1; }

# amplitude of the pink-noise source (0..1). Speech in these clips peaks ~0.3-0.6,
# so 0.04 reads as light room tone and 0.11 as a loud floor.
LIGHT_AMP="${LIGHT_AMP:-0.04}"
HEAVY_AMP="${HEAVY_AMP:-0.11}"

mix() {
  local src="$1" out="$2" amp="$3"
  # pink noise → gentle bandpass (300–3400 Hz, telephone/vocal band) → mix with speech,
  # trim to the speech length, keep 16k mono.
  ffmpeg -hide_banner -loglevel error -y -i "$src" \
    -filter_complex \
    "anoisesrc=c=pink:a=${amp}:d=30,highpass=f=250,lowpass=f=3600[n];[0:a][n]amix=inputs=2:duration=first:normalize=0[out]" \
    -map "[out]" -ar 16000 -ac 1 "$out"
}

count=0
for f in "$DIR"/*.wav; do
  [ -e "$f" ] || continue
  base="$(basename "$f" .wav)"
  case "$base" in
    *__noisy|*__synth-*) continue ;;  # don't degrade already-noisy files
  esac
  mix "$f" "$DIR/${base}__synth-light.wav" "$LIGHT_AMP"
  mix "$f" "$DIR/${base}__synth-heavy.wav" "$HEAVY_AMP"
  echo "  ${base}.wav -> +synth-light +synth-heavy"
  count=$((count+1))
done

echo "Done. Added synthetic-noise variants for ${count} clean clip(s) in $DIR"
echo "Run: node --env-file=.env src/services/voice/harness/measure.mjs \"$DIR\""
