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
            rows.append((r["path"], int(r["label"])))
    return rows


def split_rows(rows, val_frac, seed):
    rnd = random.Random(seed)
    rnd.shuffle(rows)
    n_val = int(len(rows) * val_frac)
    return rows[n_val:], rows[:n_val]


class WakeDataset(Dataset):
    def __init__(self, rows, cfg):
        self.rows = rows
        self.logmel = LogMel(cfg)
        self.win = self.logmel.win_samples

    def __len__(self):
        return len(self.rows)

    def __getitem__(self, i):
        path, label = self.rows[i]
        wav, _ = sf.read(path, dtype="float32")
        if wav.ndim > 1:
            wav = wav.mean(axis=1)
        t = torch.from_numpy(np.ascontiguousarray(wav))
        feat = self.logmel(t)                      # [1, n_mels, T]
        return feat, torch.tensor([float(label)])
