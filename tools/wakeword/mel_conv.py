"""ONNX-exportable log-mel front-end, numerically matching features.LogMel (torchaudio).

torch.stft won't ONNX-export (complex types), so STFT is done as a conv1d with windowed-DFT
basis weights, then a mel-filterbank matmul. All ops (Conv, MatMul, Log, ReduceMean/Std) are
supported by onnxruntime-web. Verified against LogMel by compare_mel.py.
"""
import math
import torch
import torch.nn as nn
import torch.nn.functional as F
import torchaudio
from features import frames_for


class MelConv(nn.Module):
    def __init__(self, cfg):
        super().__init__()
        f = cfg["features"]; sr = cfg["sample_rate"]
        self.n_fft = f["n_fft"]; self.hop = f["hop"]
        self.win_samples, self.T = frames_for(cfg)
        self.norm_mean = float(f.get("norm_mean", 0.0))
        self.norm_std = float(f.get("norm_std", 1.0))
        n_freq = self.n_fft // 2 + 1
        win = torch.hann_window(self.n_fft, periodic=True)              # matches torch.stft default
        n = torch.arange(self.n_fft).float()
        k = torch.arange(n_freq).float().unsqueeze(1)                    # [n_freq,1]
        ang = 2 * math.pi * k * n.unsqueeze(0) / self.n_fft             # [n_freq, n_fft]
        # conv weights [out=n_freq, in=1, kernel=n_fft]
        self.register_buffer("wr", (torch.cos(ang) * win).unsqueeze(1))
        self.register_buffer("wi", (-torch.sin(ang) * win).unsqueeze(1))
        fb = torchaudio.functional.melscale_fbanks(
            n_freq, f.get("fmin", 20), f.get("fmax", sr // 2), f["n_mels"], sr,
            norm=None, mel_scale="htk")                                  # [n_freq, n_mels]
        self.register_buffer("fb", fb)

    def forward(self, wav):                                             # wav [1, win_samples]
        pad = self.n_fft // 2
        x = F.pad(wav, (pad, pad), mode="reflect").unsqueeze(1)         # [1,1,L] (center=True)
        re = F.conv1d(x, self.wr, stride=self.hop)                      # [1, n_freq, frames]
        im = F.conv1d(x, self.wi, stride=self.hop)
        power = re * re + im * im                                       # |stft|^2
        mel = power.transpose(1, 2) @ self.fb                           # [1, frames, n_mels]
        m = torch.log(mel.transpose(1, 2) + 1e-6)                       # [1, n_mels, frames]
        m = (m - self.norm_mean) / self.norm_std                        # FIXED norm (matches features.py)
        if m.shape[-1] < self.T:
            m = F.pad(m, (0, self.T - m.shape[-1]))
        else:
            m = m[..., : self.T]
        return m                                                       # [1, n_mels, T]
