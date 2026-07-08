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

def test_dwell_clipped_for_unclosed_sessions():
    # a session "open" ~24h is an unclosed-session artifact, not a real dwell → clipped to the cap
    out = spot_signals([_s("A", 0, 1440)], days=1)
    assert out["median_dwell_min"] == 240


# tests/test_awareness_signals.py — append
from src.awareness.signals import order_signals, seating_signals

def _o(otype, source="direct", table=True, hour=20, total=200, session=None, paid_gap_min=None):
    o = {"orderType": otype, "source": source, "tableType": "dine_in",
         "tableId": "T1" if table else None, "total": total,
         "createdAt": datetime(2026, 7, 1, hour, 0), "placedAt": None, "sessionId": session}
    if paid_gap_min is not None:
        o["payment"] = {"paidAt": datetime(2026, 7, 1, hour, 0) + timedelta(minutes=paid_gap_min)}
    return o

def test_order_signals_channel_and_service():
    orders = [_o("counter", table=False), _o("counter", table=False),
              _o("dine_in"), _o("delivery", table=False),
              _o("dine_in", source="swiggy", table=False)]
    out = order_signals(orders)
    assert out["channelMix"]["counter"] == 0.4
    assert out["channelMix"]["aggregator"] == 0.2          # swiggy/zomato
    assert 0 < out["serviceStyle"]["dineIn"] <= 1
    assert out["container"]["table"] + out["container"]["direct"] == 1.0

def test_rhythm_peak_and_baseline():
    orders = [_o("dine_in", hour=20) for _ in range(8)] + [_o("dine_in", hour=15) for _ in range(2)]
    out = order_signals(orders)
    assert out["rhythm"]["ordersPerDayAvg"] >= 1
    assert len(out["rhythm"]["hourlyBaseline"]) == 24
    assert out["rhythm"]["peakWindows"] and out["rhythm"]["peakWindows"][0]["start"] == "20:00"

def test_seating_signals():
    tables = [{"capacity": 4}, {"capacity": 2}, {"capacity": None}]   # None → default 4
    out = seating_signals(tables)
    assert out["spot_count"] == 3 and out["seating_capacity"] == 10
    assert round(out["seats_per_spot"], 2) == 3.33

def test_seating_no_tables():
    out = seating_signals([])
    assert out["spot_count"] == 0 and out["seats_per_spot"] is None

def test_orders_per_session():
    orders = [_o("dine_in", session="S1"), _o("dine_in", session="S1"), _o("dine_in", session="S1"),
              _o("dine_in", session="S2"), _o("counter", table=False, session=None)]  # counter: no session
    assert order_signals(orders)["orders_per_session"] == 2.0   # (3 + 1) / 2 sessions

def test_orders_per_session_none_when_no_sessions():
    assert order_signals([_o("counter", table=False, session=None)])["orders_per_session"] is None

def test_pay_at_order_ratio():
    orders = [_o("counter", table=False, paid_gap_min=0),   # paid at order → slot
              _o("counter", table=False, paid_gap_min=1),   # paid at order
              _o("dine_in", paid_gap_min=55)]                # paid 55 min later → seat
    assert order_signals(orders)["pay_at_order_ratio"] == round(2 / 3, 2)

def test_pay_at_order_ratio_none_when_no_payment():
    assert order_signals([_o("dine_in")])["pay_at_order_ratio"] is None
