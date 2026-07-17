"""Manifest → (log-mel, label) dataset. Holds out entire noise/synthetic sources in val so
generalization to unseen ambient is actually measured (not just memorized clips)."""
import csv, random
import numpy as np
import soundfile as sf
import torch
from torch.utils.data import Dataset
from features import LogMel


def load_manifest(path):
    rows = []
    with open(path) as f:
        for r in csv.DictReader(f):
            rows.append((r["path"], int(r["label"]), r.get("source", "synthetic")))
    return rows


def split_by_source(rows, val_frac, seed, holdout_sources):
    """Hold out entire sources into val (so generalization to unseen real conditions is measured,
    not memorized), then split the remaining rows randomly by val_frac."""
    holdout = set(holdout_sources or [])
    forced_val = [r for r in rows if r[2] in holdout]
    rest = [r for r in rows if r[2] not in holdout]
    rnd = random.Random(seed)
    rnd.shuffle(rest)
    n_val = int(len(rest) * val_frac)
    return rest[n_val:], forced_val + rest[:n_val]


class WakeDataset(Dataset):
    def __init__(self, rows, cfg):
        self.rows = rows
        self.logmel = LogMel(cfg)
        self.win = self.logmel.win_samples

    def __len__(self):
        return len(self.rows)

    def __getitem__(self, i):
        path, label, _source = self.rows[i]
        wav, _ = sf.read(path, dtype="float32")
        if wav.ndim > 1:
            wav = wav.mean(axis=1)
        t = torch.from_numpy(np.ascontiguousarray(wav))
        feat = self.logmel(t)                      # [1, n_mels, T]
        return feat, torch.tensor([float(label)])
