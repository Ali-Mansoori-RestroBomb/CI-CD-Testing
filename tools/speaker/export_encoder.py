#!/usr/bin/env python3
"""P1 spike — export a pretrained speaker encoder to ONNX for onnxruntime-web.

Candidate #1: Resemblyzer VoiceEncoder (GE2E d-vector, 3-layer LSTM + linear → 256-d, already
L2-normalized in forward). Small, ort-web-friendly ops (LSTM/MatMul/Relu). Front-end = 40-mel
power spectrogram (no log), win 25ms / hop 10ms @ 16kHz.

This spike exports the ENCODER taking mel frames [1, T, 40] → embedding [1, 256] to validate the
core model runs in ort-web at an acceptable size. The mel front-end is baked into an e2e graph
in a follow-up once the core is confirmed (mirrors the wake model's mel_conv approach).

Usage: python export_encoder.py --out ../../client/public/wake/speaker_encoder.onnx
"""
import argparse
import sys
import types
from pathlib import Path
import numpy as np
import torch

# Resemblyzer's package __init__ imports audio preprocessing (webrtcvad + librosa) that won't
# build on this Mac (llvmlite). We only need the torch encoder weights, so stub those modules —
# their functions are never called here (we bake our own mel front-end for the browser).
for _m in ("webrtcvad", "librosa"):
    if _m not in sys.modules:
        sys.modules[_m] = types.ModuleType(_m)
# audio.py: `from scipy.ndimage.morphology import binary_dilation` (moved in modern scipy)
try:
    import scipy.ndimage
    if not hasattr(scipy.ndimage, "morphology"):
        _mm = types.ModuleType("scipy.ndimage.morphology")
        _mm.binary_dilation = getattr(scipy.ndimage, "binary_dilation", lambda *a, **k: a[0])
        sys.modules["scipy.ndimage.morphology"] = _mm
except Exception:
    pass

from resemblyzer.voice_encoder import VoiceEncoder
from resemblyzer.hparams import mel_n_channels
try:
    from onnxruntime.quantization import quantize_dynamic, QuantType
    HAVE_QUANT = True
except Exception:
    HAVE_QUANT = False


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default="../../client/public/wake/speaker_encoder.onnx")
    args = ap.parse_args()
    out = Path(args.out); out.parent.mkdir(parents=True, exist_ok=True)
    raw = out.with_suffix(".fp32.onnx")

    enc = VoiceEncoder("cpu")
    enc.eval()
    nparams = sum(p.numel() for p in enc.parameters())
    print(f"[spk] resemblyzer VoiceEncoder params={nparams} (~{nparams*4/1e6:.1f}MB fp32)")

    # forward already returns L2-normalized embeddings. Wrap so the graph input is mel [1,T,40].
    class Enc(torch.nn.Module):
        def __init__(self, e): super().__init__(); self.e = e
        def forward(self, mels):            # [1, T, 40]
            return self.e(mels)             # [1, 256], unit-norm

    T = 160  # ~1.6s of 10ms frames; dynamic at export
    dummy = torch.rand(1, T, mel_n_channels)
    torch.onnx.export(
        Enc(enc), dummy, str(raw),
        input_names=["mels"], output_names=["embedding"],
        dynamic_axes={"mels": {1: "frames"}}, opset_version=17,
    )
    print(f"[spk] fp32 ONNX {raw}  {raw.stat().st_size/1e6:.2f} MB")

    if HAVE_QUANT:
        quantize_dynamic(str(raw), str(out), weight_type=QuantType.QInt8)
        print(f"[spk] int8 ONNX {out}  {out.stat().st_size/1e6:.2f} MB")
    else:
        out.write_bytes(raw.read_bytes())
        print("[spk] (no quantizer) shipped fp32")

    # list op types for ort-web compat inspection
    import onnx
    m = onnx.load(str(out))
    ops = sorted({n.op_type for n in m.graph.node})
    print(f"[spk] EMBED_DIM=256  ops={ops}")


if __name__ == "__main__":
    main()
