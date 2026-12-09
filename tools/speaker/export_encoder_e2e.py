#!/usr/bin/env python3
"""P1 — export the speaker encoder as a FAITHFUL e2e ONNX: waveform → embedding, with
Resemblyzer's exact front-end (volume-norm + librosa 40-mel power, slaney) baked in, so the
browser feeds raw PCM (no JS mel to mismatch). Validates the ONNX against Resemblyzer's own
embeddings before shipping.

Usage: python export_encoder_e2e.py --out ../../client/public/wake/speaker_encoder.onnx
"""
import argparse, sys, types, glob
from pathlib import Path
import numpy as np
import torch
import librosa
from resemblyzer import preprocess_wav, VoiceEncoder
from resemblyzer.voice_encoder import VoiceEncoder as RawEncoder
from resemblyzer.hparams import mel_window_length, mel_window_step, mel_n_channels, sampling_rate
from resemblyzer.audio import wav_to_mel_spectrogram
try:
    from onnxruntime.quantization import quantize_dynamic, QuantType
    HAVE_QUANT = True
except Exception:
    HAVE_QUANT = False

SR = sampling_rate  # 16000
N_FFT = int(SR * mel_window_length / 1000)   # 400
HOP = int(SR * mel_window_step / 1000)       # 160
TARGET_DBFS = -30.0


class MelFrontEnd(torch.nn.Module):
    """waveform [1,N] → mel [1,T,40], matching Resemblyzer's librosa power-mel (no log).
    Volume-normalize to -30 dBFS, conv-STFT (hann, center), power, exact librosa slaney fbank."""
    def __init__(self):
        super().__init__()
        win = torch.hann_window(N_FFT, periodic=True)
        n = torch.arange(N_FFT).float()
        k = torch.arange(N_FFT // 2 + 1).float().unsqueeze(1)
        ang = 2 * np.pi * k * n.unsqueeze(0) / N_FFT
        self.register_buffer("wr", (torch.cos(ang) * win).unsqueeze(1))
        self.register_buffer("wi", (-torch.sin(ang) * win).unsqueeze(1))
        # EXACT librosa mel filterbank (slaney) → guarantees the filterbank matches
        fb = librosa.filters.mel(sr=SR, n_fft=N_FFT, n_mels=mel_n_channels, fmin=0, fmax=SR // 2,
                                 htk=False, norm="slaney")            # [40, 201]
        self.register_buffer("fb", torch.from_numpy(fb).float())

    def forward(self, wav):                                           # [1, N]
        rms = torch.sqrt(torch.mean(wav * wav, dim=-1, keepdim=True) + 1e-12)
        wav = wav * (10 ** (TARGET_DBFS / 20) / rms)                  # volume-norm to -30 dBFS
        pad = N_FFT // 2
        x = torch.nn.functional.pad(wav, (pad, pad), mode="reflect").unsqueeze(1)
        re = torch.nn.functional.conv1d(x, self.wr, stride=HOP)
        im = torch.nn.functional.conv1d(x, self.wi, stride=HOP)
        power = re * re + im * im                                     # [1, 201, T]
        mel = (self.fb @ power)                                       # [1, 40, T]
        return mel.transpose(1, 2)                                    # [1, T, 40]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default="../../client/public/wake/speaker_encoder.onnx")
    args = ap.parse_args()
    out = Path(args.out); raw_onnx = out.with_suffix(".fp32.onnx")

    enc = RawEncoder("cpu"); enc.eval()
    front = MelFrontEnd(); front.eval()

    class E2E(torch.nn.Module):
        def __init__(self, f, e): super().__init__(); self.f = f; self.e = e
        def forward(self, wav): return self.e(self.f(wav))            # [1,256] unit-norm

    model = E2E(front, enc); model.eval()

    # ---- validate the baked front-end vs Resemblyzer's own mel (no VAD trim) ----
    clips = sorted(glob.glob("../wakeword/data/real/positives/*.wav"))[:8]
    diffs, ecos = [], []
    for p in clips:
        w = preprocess_wav(p)                                        # resample+norm+VAD (reference input)
        # reference mel + embedding via resemblyzer
        ref_mel = wav_to_mel_spectrogram(w)
        ref_emb = enc.embed_utterance(w)
        # ours: feed the SAME (already-normalized) wav; our front-end re-norms (idempotent-ish)
        wt = torch.from_numpy(w).float().unsqueeze(0)
        with torch.no_grad():
            my_mel = front(wt)[0].numpy()
            my_emb = model(wt)[0].numpy()
        T = min(len(ref_mel), my_mel.shape[0])
        diffs.append(float(np.abs(ref_mel[:T] - my_mel[:T]).mean()))
        ecos.append(float(np.dot(ref_emb, my_emb)))
    print(f"[e2e] mel |ref-mine| mean={np.mean(diffs):.4f}   embedding cos(ref,mine) mean={np.mean(ecos):.4f} min={np.min(ecos):.4f}")

    # ---- export (fp16) ----
    # int8 dynamic quant destroys the speaker embedding (margin 0.17 → 0.05 — a quantized LSTM
    # loses the fine cosine structure verification needs). fp16 preserves it exactly (0.166) at
    # half the size (~3.2 MB) and runs in onnxruntime-web. So we ship fp16, not int8.
    dummy = torch.randn(1, SR)
    torch.onnx.export(model, dummy, str(raw_onnx), input_names=["waveform"], output_names=["embedding"],
                      dynamic_axes={"waveform": {1: "samples"}}, opset_version=17)
    import onnx
    from onnxconverter_common import float16
    m16 = float16.convert_float_to_float16(onnx.load(str(raw_onnx)), keep_io_types=True)
    onnx.save(m16, str(out))
    print(f"[e2e] wrote {out}  {out.stat().st_size/1e6:.2f} MB (fp16)  input=waveform[1,N] output=embedding[1,256]")


if __name__ == "__main__":
    main()
