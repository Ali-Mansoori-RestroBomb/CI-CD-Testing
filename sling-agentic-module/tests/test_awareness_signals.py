# tests/test_awareness_signals.py
from datetime import datetime, timedelta
from src.awareness.signals import spot_signals

def _s(table, start_min, dur_min, day=0):
    base = datetime(2026, 7, 1) + timedelta(days=day)
    st = base + timedelta(minutes=start_min)
    return {"tableId": table, "startedAt": st,
            "endedAt": st + timedelta(minutes=dur_min) if dur_min is not None else None}

def test_spot_signals_dwell_and_recycle():
    # table A reused 3x in one day, ~10 min each → slot-ish
    sessions = [_s("A", 0, 10), _s("A", 20, 10), _s("A", 40, 10), _s("B", 0, 12)]
    out = spot_signals(sessions, days=1)
    assert 9 <= out["median_dwell_min"] <= 12
    assert out["recycle_rate_per_day"] >= 1.5      # A alone did 3/day

def test_open_sessions_ignored_for_dwell():
    sessions = [_s("A", 0, 10), _s("A", 30, None)]   # one still open
    out = spot_signals(sessions, days=1)
    assert out["median_dwell_min"] == 10             # open one excluded

def test_concurrency_peak_counts_overlap():
    # 3 sessions overlapping in the same window
    sessions = [_s("A", 0, 30), _s("B", 5, 30), _s("C", 10, 30), _s("D", 100, 5)]
    out = spot_signals(sessions, days=1)
    assert out["concurrency_peak"] == 3

def test_empty_sessions_none():
    out = spot_signals([], days=21)
    assert out["median_dwell_min"] is None and out["recycle_rate_per_day"] is None
