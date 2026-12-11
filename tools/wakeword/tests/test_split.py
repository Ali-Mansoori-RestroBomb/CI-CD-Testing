import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from source_split import split_by_source


def test_holdout_sources_are_entirely_in_val():
    rows = [("a.wav", 1, "real_pos_bt"), ("b.wav", 1, "real_pos_bt"),
            ("c.wav", 0, "real_amb"), ("d.wav", 1, "synthetic_pos"),
            ("e.wav", 0, "synthetic"), ("f.wav", 0, "synthetic")]
    train, val = split_by_source(rows, val_frac=0.5, seed=1, holdout_sources=["real_pos_bt", "real_amb"])
    val_sources = {r[2] for r in val}
    train_sources = {r[2] for r in train}
    assert "real_pos_bt" in val_sources and "real_amb" in val_sources
    assert "real_pos_bt" not in train_sources and "real_amb" not in train_sources
    # the 3 synthetic rows are split by val_frac (≈ half)
    assert len(train) >= 1
