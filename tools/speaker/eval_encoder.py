#!/usr/bin/env python3
"""P1 spike — validate speaker SEPARATION of the exported encoder.

Genuine speaker = the real recorded "Suno Chotu" clips (one person). Impostors = the synthetic
piper TTS "suno chotu" positives (different voices). Enroll on half the genuine clips (mean
embedding), then measure cosine of held-out genuine vs impostors. Want: genuine ≫ impostor.

Mel front-end approximates resemblyzer's (librosa melspectrogram: sr16k, n_fft400, hop160,
40-mel, power=2, slaney). Faithful enough to gauge separation; the client bakes a matching mel.

Usage: python eval_encoder.py --onnx ../../client/public/wake/speaker_encoder.onnx
"""
import argparse, glob
import numpy as np
import soundfile as sf
import torch
import torchaudio
import onnxruntime as ort

SR = 16000
MEL = torchaudio.transforms.MelSpectrogram(
    sample_rate=SR, n_fft=400, hop_length=160, n_mels=40,
    f_min=0.0, f_max=8000.0, power=2.0, norm="slaney", mel_scale="slaney")


def normalize_volume(w, target_dbfs=-30.0):
    # resemblyzer preprocess: scale to a target dBFS (LSTM has no input norm → scale matters)
    rms = np.sqrt(np.mean(w ** 2) + 1e-12)
    dbfs = 20 * np.log10(rms + 1e-9)
    return (w * (10 ** ((target_dbfs - dbfs) / 20))).astype(np.float32)


def mels_of(path):
    w, sr = sf.read(path, dtype="float32")
    if w.ndim > 1: w = w.mean(axis=1)
    if sr != SR:
        w = torchaudio.functional.resample(torch.from_numpy(w), sr, SR).numpy()
    w = normalize_volume(w)
    m = MEL(torch.from_numpy(np.ascontiguousarray(w)))  # [40, frames]
    return m.T.unsqueeze(0).numpy()                      # [1, frames, 40]


def embed(sess, path):
    m = mels_of(path)
    out = sess.run(None, {sess.get_inputs()[0].name: m})[0]
    return out.ravel().astype(np.float32)  # [256], unit-norm


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--onnx", default="../../client/public/wake/speaker_encoder.onnx")
    args = ap.parse_args()
    sess = ort.InferenceSession(args.onnx, providers=["CPUExecutionProvider"])

    wk = "../wakeword/data"
    genuine = sorted(glob.glob(f"{wk}/real/positives/*.wav"))
    impostor = sorted(glob.glob(f"{wk}/positives/pos_*.wav"))[:40]  # piper TTS voices
    print(f"[eval] genuine clips={len(genuine)}  impostor(TTS) clips={len(impostor)}")

    g = [embed(sess, p) for p in genuine]
    half = max(1, len(g) // 2)
    enroll = np.mean(g[:half], axis=0); enroll /= (np.linalg.norm(enroll) + 1e-9)
    held = g[half:]
    imp = [embed(sess, p) for p in impostor]

    cos = lambda a, b: float(np.dot(a, b))
    gs = np.array([cos(enroll, v) for v in held])
    is_ = np.array([cos(enroll, v) for v in imp])
    print(f"[eval] genuine  cosine  n={len(gs)}  mean={gs.mean():.3f}  min={gs.min():.3f}")
    print(f"[eval] impostor cosine  n={len(is_)} mean={is_.mean():.3f}  max={is_.max():.3f}")
    margin = gs.mean() - is_.mean()
    thr = (gs.min() + is_.max()) / 2
    sep_ok = gs.min() > is_.max()
    print(f"[eval] margin(mean)={margin:.3f}  suggested acceptThreshold≈{thr:.2f}  clean-separation={sep_ok}")
    print(f"[eval] {'PASS' if margin >= 0.15 else 'WEAK'} — genuine {'clears' if sep_ok else 'overlaps'} impostors")


if __name__ == "__main__":
    main()
