#!/usr/bin/env python3
"""Per-file scores for the real ambient/hardneg val windows, so we can inspect which specific
clips fire and check for contamination vs channel-overfit."""
import argparse
from pathlib import Path
import numpy as np
import soundfile as sf
import torch
import yaml
from dataset import load_manifest, split_by_source
from features import LogMel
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
    net.eval()
    logmel = LogMel(cfg)

    focus = {"real_amb", "real_hardneg"}
    out = []
    with torch.no_grad():
        for path, label, source in val_rows:
            if source not in focus:
                continue
            wav, _ = sf.read(path, dtype="float32")
            if wav.ndim > 1:
                wav = wav.mean(axis=1)
            peak = float(np.max(np.abs(wav))) if len(wav) else 0.0
            feat = logmel(torch.from_numpy(np.ascontiguousarray(wav)))
            score = float(torch.sigmoid(net(feat.unsqueeze(0).to(device))).cpu().item())
            out.append((score, peak, source, Path(path).name))
    out.sort(reverse=True)
    print(f"{'score':>6} {'peak':>6}  {'source':<12} file")
    for score, peak, source, name in out:
        print(f"{score:6.3f} {peak:6.3f}  {source:<12} {name}")


if __name__ == "__main__":
    main()
