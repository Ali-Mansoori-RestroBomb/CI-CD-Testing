#!/usr/bin/env python3
"""Measure (1) raw log-mel mean/std over the TRAIN split → fixed-normalization constants,
and (2) RMS distributions of real positives vs real ambient → a safe energy-gate threshold."""
import numpy as np
import soundfile as sf
import torch
import torchaudio
import yaml
from dataset import load_manifest, split_by_source

cfg = yaml.safe_load(open("config.yaml"))
f = cfg["features"]; SR = cfg["sample_rate"]
win = int(SR * f["window_ms"] / 1000)
mel = torchaudio.transforms.MelSpectrogram(
    sample_rate=SR, n_fft=f["n_fft"], hop_length=f["hop"], n_mels=f["n_mels"],
    f_min=f.get("fmin", 20), f_max=f.get("fmax", SR // 2), power=2.0)


def raw_logmel(wav):
    t = torch.from_numpy(np.ascontiguousarray(wav)).unsqueeze(0)
    if t.shape[-1] < win:
        t = torch.nn.functional.pad(t, (0, win - t.shape[-1]))
    else:
        t = t[..., -win:]
    return torch.log(mel(t) + 1e-6)


def rms(wav):
    return float(np.sqrt(np.mean(np.asarray(wav, dtype=np.float32) ** 2) + 1e-12))


rows = load_manifest("data/manifest.csv")
holdout = cfg.get("real", {}).get("holdout_sources", [])
train_rows, _ = split_by_source(rows, cfg["split"]["val_frac"], cfg["split"]["seed"], holdout)

# (1) fixed-norm constants over a sample of the TRAIN split
rng = np.random.default_rng(0)
sample = [train_rows[i] for i in rng.choice(len(train_rows), size=min(600, len(train_rows)), replace=False)]
vals = []
for path, _l, _s in sample:
    w, sr = sf.read(path, dtype="float32")
    if w.ndim > 1:
        w = w.mean(axis=1)
    vals.append(raw_logmel(w).numpy().ravel())
allv = np.concatenate(vals)
print(f"[fixed-norm] raw log-mel over {len(sample)} train clips: mean={allv.mean():.4f} std={allv.std():.4f}")

# (2) RMS of real positives vs real ambient (for the energy gate)
def rms_of_source(src):
    out = []
    for path, _l, s in rows:
        if s == src:
            w, sr = sf.read(path, dtype="float32")
            if w.ndim > 1:
                w = w.mean(axis=1)
            out.append(rms(w))
    return np.array(out)

pos = rms_of_source("real_pos")
amb = rms_of_source("real_amb")
if len(pos):
    print(f"[gate] real_pos RMS  n={len(pos)} min={pos.min():.4f} p05={np.percentile(pos,5):.4f} median={np.median(pos):.4f}")
if len(amb):
    print(f"[gate] real_amb RMS  n={len(amb)} min={amb.min():.4f} median={np.median(amb):.4f} p90={np.percentile(amb,90):.4f} max={amb.max():.4f}")
