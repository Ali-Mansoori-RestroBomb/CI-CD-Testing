"""Log-mel front-end. MUST match the browser front-end (client wakeWord.js, Task 7).

One window = window_ms of 16 kHz audio → log-mel [n_mels, T]. Pad/trim to a fixed T so the
model input is constant. Kept tiny and dependency-light (torch + torchaudio only).
"""
import torch
import torchaudio


def frames_for(cfg):
    win = int(cfg["sample_rate"] * cfg["features"]["window_ms"] / 1000)
    hop = cfg["features"]["hop"]
    return win, 1 + win // hop  # fixed T for a full window


class LogMel(torch.nn.Module):
    def __init__(self, cfg):
        super().__init__()
        f = cfg["features"]
        self.win_samples, self.T = frames_for(cfg)
        self.norm_mean = float(f.get("norm_mean", 0.0))
        self.norm_std = float(f.get("norm_std", 1.0))
        self.mel = torchaudio.transforms.MelSpectrogram(
            sample_rate=cfg["sample_rate"],
            n_fft=f["n_fft"],
            hop_length=f["hop"],
            n_mels=f["n_mels"],
            f_min=f.get("fmin", 20),
            f_max=f.get("fmax", cfg["sample_rate"] // 2),
            power=2.0,
        )

    def forward(self, wav):
        """wav: [samples] or [1, samples] float32 in [-1,1] → [1, n_mels, T]."""
        if wav.dim() == 1:
            wav = wav.unsqueeze(0)
        # fix length to exactly one window
        n = wav.shape[-1]
        if n < self.win_samples:
            wav = torch.nn.functional.pad(wav, (0, self.win_samples - n))
        elif n > self.win_samples:
            wav = wav[..., -self.win_samples:]
        m = self.mel(wav)                       # [1, n_mels, frames]
        m = torch.log(m + 1e-6)
        # FIXED normalization (constants baked from the train corpus). Per-clip mean/var norm
        # exploded silent windows (tiny std) into confident-positive maps; fixed norm keeps
        # silence at the floor. MUST match mel_conv.py (baked into the e2e ONNX) exactly.
        m = (m - self.norm_mean) / self.norm_std
        if m.shape[-1] < self.T:
            m = torch.nn.functional.pad(m, (0, self.T - m.shape[-1]))
        else:
            m = m[..., : self.T]
        return m  # [1, n_mels, T]
