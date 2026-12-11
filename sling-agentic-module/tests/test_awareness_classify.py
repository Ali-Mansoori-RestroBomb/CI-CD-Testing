from src.awareness.classify import classify_spot_semantics

def test_ktown_kebabji_style_is_slot():
    # short dwell, fast recycle, few seats/spot, lots of takeaway, one-and-done, pay now, tabs≈seats
    out = classify_spot_semantics({"median_dwell_min": 9, "recycle_rate_per_day": 6,
                                    "seats_per_spot": 0.6, "takeaway_ratio": 0.7,
                                    "orders_per_session": 1.0, "pay_at_order_ratio": 0.8,
                                    "concurrency_vs_seating": 1.3})
    assert out["kind"] == "slot" and out["confidence"] > 0.5

def test_sipkush_style_is_seat():
    out = classify_spot_semantics({"median_dwell_min": 48, "recycle_rate_per_day": 1.5,
                                    "seats_per_spot": 4.0, "takeaway_ratio": 0.1,
                                    "orders_per_session": 3.2, "pay_at_order_ratio": 0.1,
                                    "concurrency_vs_seating": 0.3})
    assert out["kind"] == "seat" and out["confidence"] > 0.5

def test_concurrency_exceeding_seats_forces_slot():
    # more open tabs than physical seats is near-proof of slot, even with neutral other signals
    out = classify_spot_semantics({"median_dwell_min": 20, "recycle_rate_per_day": 3,
                                    "seats_per_spot": 2.0, "takeaway_ratio": 0.25,
                                    "concurrency_vs_seating": 1.5})
    assert out["kind"] == "slot"

def test_many_rounds_per_session_leans_seat():
    out = classify_spot_semantics({"orders_per_session": 4.0, "median_dwell_min": 40})
    assert out["kind"] in ("seat", "mixed")

def test_ambiguous_is_mixed():
    out = classify_spot_semantics({"median_dwell_min": 20, "recycle_rate_per_day": 3,
                                    "seats_per_spot": 2.0, "takeaway_ratio": 0.25})
    assert out["kind"] == "mixed"

def test_high_seats_per_spot_does_not_vote_seat():
    # default table capacity (4) inflates seats-per-spot; it must NOT drag a short-dwell slot to seat
    out = classify_spot_semantics({"median_dwell_min": 8, "seats_per_spot": 4.0})
    assert out["kind"] == "slot"

def test_missing_signals_abstain_not_crash():
    out = classify_spot_semantics({"takeaway_ratio": 0.7})   # only one signal present
    assert out["kind"] in ("slot", "mixed") and 0.0 <= out["confidence"] <= 1.0
