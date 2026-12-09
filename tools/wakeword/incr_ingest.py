#!/usr/bin/env python3
"""Fast manifest rebuild: keep the existing SYNTHETIC clips (already on disk from the last gen),
re-ingest the real clips from data/real/ (now with more JBL/iPhone "suno" hard-negatives), and
write a fresh manifest. Skips the ~18-min piper synthesis since the synthetic corpus is unchanged."""
import csv, random
from pathlib import Path
import numpy as np
import yaml
from gen_data import ingest_real, load_noise_pool, window_samples

cfg = yaml.safe_load(open("config.yaml"))
random.seed(cfg["split"]["seed"]); np.random.seed(cfg["split"]["seed"])
win = window_samples(cfg)
data = Path("data")

# 1) keep the synthetic rows from the current manifest (files already on disk)
synth = []
with open(data / "manifest.csv") as f:
    for r in csv.DictReader(f):
        src = r.get("source", "synthetic")
        if src.startswith("synthetic") and Path(r["path"]).exists():
            synth.append((r["path"], int(r["label"]), src))
print(f"[incr] kept {len(synth)} synthetic rows")

# 2) re-ingest ALL real clips (old + newly recorded) with augmentation
noise_pool = load_noise_pool(cfg)
real_rows = []
nreal = ingest_real(cfg, real_rows, win, noise_pool)
pos = sum(1 for _, l, _ in real_rows if l == 1)
print(f"[incr] real clips ingested: {nreal} ({pos} pos / {nreal - pos} neg)")

# 3) combine + shuffle + write
rows = synth + real_rows
random.shuffle(rows)
with open(data / "manifest.csv", "w", newline="") as f:
    wr = csv.writer(f); wr.writerow(["path", "label", "source"]); wr.writerows(rows)
tp = sum(1 for _, l, _ in rows if l == 1)
print(f"[incr] manifest.csv: {len(rows)} rows ({tp} pos / {len(rows) - tp} neg)")
