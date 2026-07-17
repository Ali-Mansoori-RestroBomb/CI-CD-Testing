#!/usr/bin/env python3
"""Export the trained DS-CNN to ONNX for onnxruntime-web.

Exports the CLASSIFIER (input = log-mel window [1,1,n_mels,T]). The browser computes the
same log-mel (client wakeWord.js, Task 7 — must match config.yaml features exactly).

Usage: python export_onnx.py --config config.yaml --run runs/suno_chotu \
         --out ../../client/public/wake/suno_chotu.onnx
"""
import argparse
from pathlib import Path
import torch
import yaml
from features import frames_for
from model import WakeCNN


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--config", default="config.yaml")
    ap.add_argument("--run", default="runs/suno_chotu")
    ap.add_argument("--out", default="../../client/public/wake/suno_chotu.onnx")
    args = ap.parse_args()
    cfg = yaml.safe_load(open(args.config))

    net = WakeCNN(n_mels=cfg["features"]["n_mels"])
    net.load_state_dict(torch.load(Path(args.run) / "best.pt", map_location="cpu", weights_only=True))
    net.eval()

    # Wrap so the ONNX output is a probability in [0,1] (client just thresholds it).
    class Prob(torch.nn.Module):
        def __init__(self, m): super().__init__(); self.m = m
        def forward(self, x): return torch.sigmoid(self.m(x))

    _, T = frames_for(cfg)
    n_mels = cfg["features"]["n_mels"]
    dummy = torch.randn(1, 1, n_mels, T)
    out = Path(args.out); out.parent.mkdir(parents=True, exist_ok=True)
    torch.onnx.export(
        Prob(net), dummy, str(out),
        input_names=["logmel"], output_names=["prob"],
        dynamic_axes=None, opset_version=17,
    )
    mb = out.stat().st_size / 1e6
    print(f"[export] wrote {out}  ({mb:.2f} MB)  input=[1,1,{n_mels},{T}] output=prob[1,1]")
    print(f"[export] client mel MUST match: n_fft={cfg['features']['n_fft']} hop={cfg['features']['hop']} "
          f"n_mels={n_mels} window_ms={cfg['features']['window_ms']} T={T}")


if __name__ == "__main__":
    main()
