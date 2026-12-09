#!/usr/bin/env python3
"""Evaluate the wake model against the acceptance gate and write metrics.md.

Reports, on the held-out val split:
  - false-reject rate on positives at the operating threshold,
  - false-accepts per HOUR on negatives (windows/hour = 3600 / window_seconds),
and sweeps the threshold to pick the operating point that clears the gate.

Usage: python eval.py --config config.yaml --run runs/suno_chotu
"""
import argparse
from pathlib import Path
import numpy as np
import soundfile as sf
import torch
import yaml
from torch.utils.data import DataLoader
from dataset import WakeDataset, load_manifest, split_by_source
from model import WakeCNN
from train import pick_device


def gate_mask(rows, cfg):
    """Per-row energy gate mirroring the e2e ONNX: windows below gate_rms can never wake."""
    gate_rms = float(cfg["features"].get("gate_rms", 0.0))
    mask = np.ones(len(rows), dtype=np.float32)
    if gate_rms <= 0:
        return mask
    for i, (path, _l, _s) in enumerate(rows):
        w, _sr = sf.read(path, dtype="float32")
        if w.ndim > 1:
            w = w.mean(axis=1)
        rms = float(np.sqrt(np.mean(w.astype(np.float32) ** 2) + 1e-12)) if len(w) else 0.0
        if rms < gate_rms:
            mask[i] = 0.0
    return mask


def scores(net, loader, device):
    ps, ys = [], []
    net.eval()
    with torch.no_grad():
        for x, y in loader:
            p = torch.sigmoid(net(x.to(device))).cpu().numpy().ravel()
            ps.append(p); ys.append(y.numpy().ravel())
    return np.concatenate(ps), np.concatenate(ys)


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
    va = WakeDataset(val_rows, cfg)
    vl = DataLoader(va, batch_size=64, shuffle=False, num_workers=0)

    device = pick_device(cfg["train"]["device"])
    net = WakeCNN(n_mels=cfg["features"]["n_mels"]).to(device)
    net.load_state_dict(torch.load(run / "best.pt", map_location=device, weights_only=True))

    p, y = scores(net, vl, device)
    # Apply the same energy gate the shipped ONNX applies (val loader is shuffle=False → aligned).
    p = p * gate_mask(val_rows, cfg)
    pos, neg = p[y == 1], p[y == 0]
    win_s = cfg["features"]["window_ms"] / 1000.0
    windows_per_hour = 3600.0 / win_s
    gate = cfg["gate"]

    lines = ["# Wake-word eval — Suno Chotu", ""]
    lines.append(f"held-out positives: {len(pos)}  negatives: {len(neg)}  (window {win_s:.2f}s)")
    lines.append("")
    lines.append("| threshold | false-reject | false-accepts/hr |")
    lines.append("|---|---|---|")
    chosen = None
    for th in [round(x, 2) for x in np.arange(0.30, 0.96, 0.05)]:
        fr = float(np.mean(pos < th)) if len(pos) else 1.0
        fa_rate = float(np.mean(neg >= th)) if len(neg) else 0.0
        fa_per_hr = fa_rate * windows_per_hour
        lines.append(f"| {th:.2f} | {fr:.3f} | {fa_per_hr:.2f} |")
        if chosen is None and fa_per_hr <= gate["max_false_accepts_per_hour"] and fr <= gate["max_false_reject_rate"]:
            chosen = (th, fr, fa_per_hr)
    lines.append("")
    if chosen:
        th, fr, fa = chosen
        verdict = "PASS"
        lines.append(f"**Operating threshold = {th:.2f}** → false-reject {fr:.3f}, false-accepts {fa:.2f}/hr — **{verdict}**")
        lines.append(f"Set `VITE_WAKEWORD_THRESHOLD={th:.2f}` in the client.")
    else:
        verdict = "FAIL"
        lines.append(f"**No threshold clears the gate ({verdict})** — iterate: more/harder negatives, more positive prosody variety, or escalate the phrase per spec.")
    (run / "metrics.md").write_text("\n".join(lines) + "\n")
    print("\n".join(lines))
    print(f"\n[eval] wrote {run/'metrics.md'} — {verdict}")


if __name__ == "__main__":
    main()
