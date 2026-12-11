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
from features import frames_for, LogMel
from model import WakeCNN


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--config", default="config.yaml")
    ap.add_argument("--run", default="runs/suno_chotu")
    ap.add_argument("--out", default="../../client/public/wake/suno_chotu.onnx")
    ap.add_argument("--e2e", action="store_true",
                    help="export waveform→prob (mel baked in) so the browser feeds raw PCM — no JS mel to mismatch")
    args = ap.parse_args()
    cfg = yaml.safe_load(open(args.config))

    net = WakeCNN(n_mels=cfg["features"]["n_mels"])
    net.load_state_dict(torch.load(Path(args.run) / "best.pt", map_location="cpu", weights_only=True))
    net.eval()
    _, T = frames_for(cfg)
    n_mels = cfg["features"]["n_mels"]
    out = Path(args.out); out.parent.mkdir(parents=True, exist_ok=True)

    if args.e2e:
        # Waveform [1, win_samples] → MelConv (ONNX-exportable, matches training LogMel) →
        # classifier → prob. The browser feeds raw PCM; no JS mel to mismatch.
        from mel_conv import MelConv
        gate_rms = float(cfg["features"].get("gate_rms", 0.0))
        class E2E(torch.nn.Module):
            def __init__(self, cfg, net, gate_rms):
                super().__init__(); self.mel = MelConv(cfg); self.net = net
                self.gate_rms = gate_rms
            def forward(self, wav):
                m = self.mel(wav)             # [1, n_mels, T]
                prob = torch.sigmoid(self.net(m.unsqueeze(0)))  # [1,1]
                # Deterministic energy gate: windows below gate_rms can never wake. Kills real-mic
                # silence/room-tone (RMS ~0.001) with a wide margin under genuine wakes (RMS ≥0.042).
                rms = torch.sqrt(torch.mean(wav * wav, dim=-1, keepdim=True) + 1e-12)  # [1,1]
                gate = (rms >= self.gate_rms).to(prob.dtype)
                return prob * gate
        win = LogMel(cfg).win_samples
        dummy = torch.randn(1, win)
        torch.onnx.export(
            E2E(cfg, net, gate_rms), dummy, str(out),
            input_names=["waveform"], output_names=["prob"],
            dynamic_axes=None, opset_version=17,
        )
        print(f"[export] E2E wrote {out}  input=waveform[1,{win}] output=prob[1,1]  (mel baked in)")
    else:
        class Prob(torch.nn.Module):
            def __init__(self, m): super().__init__(); self.m = m
            def forward(self, x): return torch.sigmoid(self.m(x))
        dummy = torch.randn(1, 1, n_mels, T)
        torch.onnx.export(
            Prob(net), dummy, str(out),
            input_names=["logmel"], output_names=["prob"],
            dynamic_axes=None, opset_version=17,
        )
        print(f"[export] wrote {out}  input=[1,1,{n_mels},{T}] output=prob[1,1]")
        print(f"[export] client mel MUST match: n_fft={cfg['features']['n_fft']} hop={cfg['features']['hop']} "
              f"n_mels={n_mels} window_ms={cfg['features']['window_ms']} T={T}")
    print(f"[export] size {out.stat().st_size/1e6:.2f} MB")


if __name__ == "__main__":
    main()
