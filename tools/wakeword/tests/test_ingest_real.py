import sys
from pathlib import Path
import numpy as np, soundfile as sf
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import gen_data


def _wav(p, n=16000):
    p.parent.mkdir(parents=True, exist_ok=True)
    sf.write(p, (np.random.randn(n) * 0.1).astype(np.float32), 16000)


def test_ingest_real_labels_and_sources(tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    _wav(Path("data/real/positives/p1.wav"))
    _wav(Path("data/real/hardneg/h1.wav"))
    _wav(Path("data/real/ambient/a1.wav"))
    cfg = {
        "features": {"window_ms": 1000}, "sample_rate": 16000,
        "augment": {"speed": [1.0, 1.0], "gain_db": [0, 0], "snr_db": [20, 20], "reverb_prob": 0.0},
        "real": {"positives_dir": "data/real/positives", "hardneg_dir": "data/real/hardneg",
                 "ambient_dir": "data/real/ambient", "augment_per_clip": 2,
                 "holdout_sources": ["real_amb"]},
    }
    Path("data/positives").mkdir(parents=True, exist_ok=True)
    Path("data/negatives").mkdir(parents=True, exist_ok=True)
    rows = []
    n = gen_data.ingest_real(cfg, rows, 16000, [])
    assert n == len(rows) > 0
    labels = {r[2]: r[1] for r in rows}
    assert labels["real_pos"] == 1
    assert labels["real_hardneg"] == 0
    assert labels["real_amb"] == 0
    # every row is (path, label, source) with a real 16 kHz mono wav on disk
    for path, label, source in rows:
        w, sr = sf.read(path)
        assert sr == 16000 and w.ndim == 1 and len(w) == 16000
