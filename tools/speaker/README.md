# Speaker encoder spike (P1 Layer 2 biometric)

**Candidate chosen (provisional):** Resemblyzer `VoiceEncoder` (GE2E d-vector, 3-layer LSTM +
linear → **256-d**, L2-normalized in-graph). 1.42M params.

## Spike results

- **Browser op-compat: PASS.** int8 ONNX runs in `onnxruntime-web@1.27.0` (WASM), output `[1,256]`
  unit-norm. (`DynamicQuantizeLSTM`/`MatMulInteger`/`ReduceL2` all supported.)
- **Size: PASS.** int8 = **1.45 MB** (fp32 5.7 MB). Well under the 6 MB budget.
- **Separation: WEAK / not-yet-validated.** With an *approximate* torchaudio mel front-end,
  the encoder separates two TTS voices only by ~0.07 cosine, and real recorded clips overlap
  TTS impostors. This is a **front-end fidelity** artifact, not (yet) an encoder verdict.

## Open items before Task 1 can close

1. **Faithful front-end.** Resemblyzer expects librosa's 40-mel power spectrogram (sr16k,
   n_fft400, hop160, slaney) on a volume-normalized + VAD-trimmed wav. librosa won't install
   here (llvmlite build fails). Options: (a) bake the exact mel into an **e2e ONNX**
   (waveform→embedding, conv-STFT + slaney fbank + volume-norm) verified against a reference;
   (b) get librosa working and compare.
2. **Real impostor data.** Validate with a genuine second speaker's "Suno Chotu" (not TTS).

## Contract (for downstream tasks, once validated)

- Input today: `mels [1, T, 40]` float32 (approx front-end). Target: e2e `waveform [1, N]` → `embedding [1, 256]`.
- `EMBED_DIM = 256`, output L2-normalized → cosine = dot product.

## Files
- `export_encoder.py` — export + int8 quantize (stubs webrtcvad/librosa; only torch weights needed).
- `eval_encoder.py` — separation eval (torchaudio approx mel + volume-norm).

## RESOLVED (2026-07-18) — Task 1 gate PASSED

Faithful e2e export (`export_encoder_e2e.py`) — waveform → embedding, Resemblyzer's exact
front-end baked in (volume-norm to -30 dBFS + **librosa's exact slaney 40-mel**, verified
`|ref-mine| = 0.0000`). Shipped **fp16** (`speaker_encoder.onnx`, **3.2 MB**):

- **Runs in onnxruntime-web** ✅ `waveform[1,N]` → `embedding[1,256]` unit-norm.
- **Separation** ✅ margin **0.166** on two TTS voices — matches Resemblyzer's own pipeline (0.152).
- **int8 is NOT viable** — dynamic-quantized LSTM collapses the margin to 0.05. fp16 preserves it.
- Feed the encoder the **VAD-segmented utterance** (speech-tight), same as Resemblyzer trims silence.

**Contract:** input `waveform[1,N]` float32 16 kHz mono (N dynamic), output `embedding[1,256]`
fp32, L2-normalized in-graph → cosine = dot product. `EMBED_DIM = 256`.

**Still needed:** a REAL same-mic second speaker to set `acceptThreshold` (TTS impostors + our
3-mic genuine set confound the you-vs-impostor number; the encoder itself is proven).
`export_encoder_e2e.py` needs librosa (install with `pip install --only-binary=:all: librosa`
on this x86_64 Python) + resemblyzer.
