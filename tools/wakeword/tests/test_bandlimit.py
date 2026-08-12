import sys
from pathlib import Path
import numpy as np
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from gen_data import band_limit


def test_band_limit_preserves_shape_and_rate():
    sr = 16000
    wav = np.random.randn(sr).astype(np.float32)
    out = band_limit(wav, sr)
    assert out.shape == wav.shape
    assert out.dtype == np.float32


def test_band_limit_removes_energy_above_cutoff():
    """A narrowband HFP link carries nothing above ~4 kHz — that is what we simulate."""
    sr = 16000
    t = np.arange(sr) / sr
    high = np.sin(2 * np.pi * 6000 * t).astype(np.float32)   # above a 4 kHz cutoff
    low = np.sin(2 * np.pi * 1000 * t).astype(np.float32)    # well below it
    assert np.abs(band_limit(high, sr)).mean() < 0.2 * np.abs(high).mean()
    assert np.abs(band_limit(low, sr)).mean() > 0.7 * np.abs(low).mean()


def test_band_limit_is_not_a_passthrough():
    """Guard against someone 'optimising' this into a no-op — the whole point is
    that the model sees genuinely degraded audio during training."""
    sr = 16000
    t = np.arange(sr) / sr
    wav = (np.sin(2 * np.pi * 5000 * t) + np.sin(2 * np.pi * 500 * t)).astype(np.float32)
    out = band_limit(wav, sr)
    assert not np.allclose(out, wav, atol=1e-3)
