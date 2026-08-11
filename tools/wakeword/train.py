#!/usr/bin/env python3
"""Train the "Suno Chotu" DS-CNN. CPU-first; uses MPS automatically on a native arm64 Python.

Usage: python train.py --config config.yaml --out runs/suno_chotu [--smoke]
"""
import argparse, os
from pathlib import Path
import torch
import yaml
from torch.utils.data import DataLoader
from dataset import WakeDataset, load_manifest, split_by_source
from model import WakeCNN


def pick_device(pref):
    if pref == "cpu":
        return torch.device("cpu")
    if pref in ("auto", "mps") and torch.backends.mps.is_available():
        return torch.device("mps")
    if pref in ("auto", "cuda") and torch.cuda.is_available():
        return torch.device("cuda")
    return torch.device("cpu")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--config", default="config.yaml")
    ap.add_argument("--out", default="runs/suno_chotu")
    ap.add_argument("--smoke", action="store_true")
    ap.add_argument("--device", default=None, help="override cfg train.device (cpu|mps|auto)")
    ap.add_argument("--batch", type=int, default=None, help="override cfg train.batch_size")
    args = ap.parse_args()
    cfg = yaml.safe_load(open(args.config))
    if args.device:
        cfg["train"]["device"] = args.device
    if args.batch:
        cfg["train"]["batch_size"] = args.batch
    out = Path(args.out); out.mkdir(parents=True, exist_ok=True)

    rows = load_manifest("data/manifest.csv")
    holdout = cfg.get("real", {}).get("holdout_sources", [])
    train_rows, val_rows = split_by_source(rows, cfg["split"]["val_frac"], cfg["split"]["seed"], holdout)
    tr = WakeDataset(train_rows, cfg)
    va = WakeDataset(val_rows, cfg)
    bs = 16 if args.smoke else cfg["train"]["batch_size"]
    epochs = 2 if args.smoke else cfg["train"]["epochs"]
    tl = DataLoader(tr, batch_size=bs, shuffle=True, num_workers=0)
    vl = DataLoader(va, batch_size=bs, shuffle=False, num_workers=0)

    device = pick_device(cfg["train"]["device"])
    print(f"[train] device={device}  train={len(tr)} val={len(va)}  epochs={epochs}")
    net = WakeCNN(n_mels=cfg["features"]["n_mels"]).to(device)
    nparams = sum(p.numel() for p in net.parameters())
    print(f"[train] params={nparams}")

    # class-balance the loss (positives are the minority)
    n_pos = sum(1 for _, l, _s in train_rows if l == 1)
    n_neg = len(train_rows) - n_pos
    pos_weight = torch.tensor([max(1.0, n_neg / max(1, n_pos))], device=device)
    loss_fn = torch.nn.BCEWithLogitsLoss(pos_weight=pos_weight)
    opt = torch.optim.Adam(net.parameters(), lr=cfg["train"]["lr"])

    best = 1e9
    for ep in range(epochs):
        net.train(); tot = 0.0
        for x, y in tl:
            x, y = x.to(device), y.to(device)
            opt.zero_grad()
            loss = loss_fn(net(x), y)
            loss.backward(); opt.step()
            tot += loss.item() * len(x)
        net.eval(); vtot = 0.0
        with torch.no_grad():
            for x, y in vl:
                x, y = x.to(device), y.to(device)
                vtot += loss_fn(net(x), y).item() * len(x)
        tr_l = tot / max(1, len(tr)); va_l = vtot / max(1, len(va))
        print(f"[train] epoch {ep+1}/{epochs}  train_loss={tr_l:.4f}  val_loss={va_l:.4f}")
        if va_l < best:
            best = va_l
            # tensors only → eval/export load with weights_only=True (no arbitrary unpickle).
            torch.save(net.state_dict(), out / "best.pt")
    print(f"[train] best val_loss={best:.4f} → {out/'best.pt'}")


if __name__ == "__main__":
    main()
