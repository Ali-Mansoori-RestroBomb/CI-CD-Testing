# "Suno Chotu" wake-word — lean-local training (M1 / 8 GB)

Trains a tiny (~60–120 K param) on-device wake-word model for Sling POS voice. Everything
runs on this Mac; the only output that ships is `client/public/wake/suno_chotu.onnx`.
Spec/plan: `docs/superpowers/specs/2026-07-17-sling-voice-ondevice-wakeword-design.md`,
`docs/superpowers/plans/2026-07-17-sling-voice-ondevice-wakeword.md`.

## Machine notes (important)

- This Mac is an **M1**, but the default shell/Python run **x86_64 under Rosetta**. Under x64
  Python, PyTorch is **CPU-only** (no Metal/MPS). The model is tiny, so CPU works — just slower.
- **To use the M1 GPU (MPS):** create a **native arm64 Python** env (miniforge-arm64 or arm64
  Homebrew) and install requirements there. `train.py` auto-selects MPS when available
  (`train.device: auto`).
- **8 GB RAM:** keep the corpus modest (defaults are already lean). Add data only if the eval
  gate fails. Don't pull the full openWakeWord negative sets here — they'll swap-thrash.

## Setup

```bash
cd tools/wakeword
python3 -m venv .venv && . .venv/bin/activate
pip install -r requirements.txt   # torch/torchaudio CPU wheels are fine
# Piper must be on PATH (already installed here). Point config.yaml positives.tts_voices at
# your local Piper .onnx voices (defaults point at the KDS-Reemerged worktree voices).
```

More Piper voices → better robustness. Drop extra `hi_IN-*.onnx` voices in and list them under
`positives.tts_voices`.

## (Optional) add real negatives

The pipeline runs with only synthetic negatives, but real ambient audio makes it far more
robust. Drop any speech/noise `.wav` files into `data/negatives_raw/` (Common Voice hi/en
clips, restaurant recordings, music). They're chopped into 1 s windows, capped at
`negatives.max_hours`.

## Run

```bash
# 0) smoke — proves the whole pipeline in ~seconds (tiny counts)
python gen_data.py --config config.yaml --smoke
python train.py    --config config.yaml --out runs/smoke --smoke
python eval.py     --config config.yaml --run runs/smoke      # metrics.md (won't clear gate on smoke data — expected)

# 1) real run
python gen_data.py --config config.yaml
python train.py    --config config.yaml --out runs/suno_chotu
python eval.py     --config config.yaml --run runs/suno_chotu # MUST clear the gate (see below)
python export_onnx.py --config config.yaml --run runs/suno_chotu --e2e \
       --out ../../client/public/wake/suno_chotu.onnx
```

**`--e2e` is not optional.** Without it you get a ~57 KB model whose input is a log-mel
`[1,1,32,101]`. Every client feeds RAW 16 kHz PCM (`wakeWord.js`, and the Android engine), so a
non-e2e model is silently unusable. With `--e2e` the mel is baked into the graph as conv/matmul
and the artifact is ~1.1 MB with `input=waveform[1,16000]`. Sanity check after exporting: if
`client/public/wake/suno_chotu.onnx` is tens of KB rather than ~1.1 MB, you exported the wrong one.

## The acceptance gate

`eval.py` writes `runs/<name>/metrics.md` with a threshold sweep and picks the operating point.
A model ships only if it clears BOTH (from `config.yaml` → `gate`):
- **false-accepts ≤ 2 / hour** on held-out ambient/negatives, and
- **false-reject ≤ 10%** on held-out positives.

It prints the `VITE_WAKEWORD_THRESHOLD` to set in the client. If nothing clears the gate:
more/harder negatives, more positive prosody variety, or escalate the phrase (per spec).

## Front-end parity — solved by `--e2e`, do not undo it

This used to be the biggest risk: the browser had to recompute the same log-mel the model was
trained on, and any drift silently tanked accuracy. **That risk is gone.** The `--e2e` export
bakes the mel into the ONNX graph (`mel_conv.py`, verified against `features.LogMel` to
prob-diff 0.0), so every client feeds raw 16 kHz PCM and reads a probability. There is no JS or
Kotlin mel to keep in sync.

Do not "optimise" by moving the mel back into client code. That reintroduces the exact class of
bug this removed, in two clients instead of one.

`export_onnx.py` still prints `n_fft / hop / n_mels / window_ms / T` — those now describe what
is *inside* the graph, useful for debugging, not something a client must reimplement.

## Files

`config.yaml` (all params) · `features.py` (log-mel, mirrored client-side) · `model.py` (DS-CNN)
· `dataset.py` · `gen_data.py` · `train.py` · `eval.py` · `export_onnx.py`. `data/`, `runs/`,
`.venv/`, wavs are git-ignored.
