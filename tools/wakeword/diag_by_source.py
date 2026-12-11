#!/usr/bin/env python3
"""Break down held-out false-accepts by SOURCE, so we can see whether the model fires on
real ambient (TV/room) vs adversarial synthetic near-miss words. Recall stays global."""
import argparse
from collections import defaultdict
from pathlib import Path
import numpy as np
import torch
import yaml
from torch.utils.data import DataLoader
from dataset import WakeDataset, load_manifest, split_by_source
from model import WakeCNN
from train import pick_device


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--config", default="config.yaml")
    ap.add_argument("--run", default="runs/suno_chotu")
    args = ap.parse_args()
    cfg = yaml.safe_load(open(args.config))
    run = Path(args.run)

    rows = load_manifest("data/manifest.csv")
    holdout = cfg.get("real", {}).get("holdout_sources", [])
    _, val_rows = split_by_source(rows, cfg["split"]["val_frac"], cfg["split"]["seed"], holdout)

    device = pick_device(cfg["train"]["device"])
    net = WakeCNN(n_mels=cfg["features"]["n_mels"]).to(device)
    net.load_state_dict(torch.load(run / "best.pt", map_location=device, weights_only=True))

    # score each val row individually, keep its source + label
    va = WakeDataset(val_rows, cfg)
    vl = DataLoader(va, batch_size=64, shuffle=False, num_workers=0)
    ps = []
    net.eval()
    with torch.no_grad():
        for x, _y in vl:
            p = torch.sigmoid(net(x.to(device))).cpu().numpy().ravel()
            ps.append(p)
    p = np.concatenate(ps)
    src = [r[2] for r in val_rows]
    lab = np.array([r[1] for r in val_rows])

    win_s = cfg["features"]["window_ms"] / 1000.0
    wph = 3600.0 / win_s

    # group scores by source
    by_src = defaultdict(list)
    for pi, s, l in zip(p, src, lab):
        by_src[s].append((pi, l))

    print(f"held-out rows: {len(val_rows)}  (window {win_s:.2f}s, {wph:.0f} windows/hr)\n")
    for th in [0.5, 0.7, 0.9, 0.95]:
        print(f"=== threshold {th:.2f} ===")
        pos = p[lab == 1]
        fr = float(np.mean(pos < th)) if len(pos) else 0.0
        print(f"  recall: false-reject {fr:.3f} on {len(pos)} positives")
        for s in sorted(by_src):
            arr = by_src[s]
            labels = np.array([l for _, l in arr])
            scores = np.array([q for q, _ in arr])
            if labels[0] == 1:
                continue  # positives handled globally
            fire = float(np.mean(scores >= th))
            print(f"  neg source {s:<14} n={len(arr):<4} fire-rate {fire:.3f}  → {fire*wph:6.1f}/hr-equiv")
        print()


if __name__ == "__main__":
    main()
