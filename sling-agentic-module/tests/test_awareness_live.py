# tests/test_awareness_live.py
from src.awareness.live_state import interpret_open_spot, hour_pace

def test_open_spot_at_slot_venue_is_forgotten_tab():
    a = interpret_open_spot(25, "slot")
    assert a and a["kind"] == "forgotten_tab" and a["minutes"] == 25

def test_open_spot_at_seat_venue_is_normal_until_extreme():
    assert interpret_open_spot(25, "seat") is None       # a diner sitting 25 min is normal
    a = interpret_open_spot(200, "seat")
    assert a and a["kind"] == "stale_session"            # 3h+ = probably never closed

def test_short_open_spot_never_flags():
    assert interpret_open_spot(5, "slot") is None
    assert interpret_open_spot(5, "seat") is None

def test_no_profile_kind_abstains():
    assert interpret_open_spot(25, None) is None         # unknown venue → no interpretation

def test_hour_pace():
    assert hour_pace(12, 6) == "busy"     # 2x baseline
    assert hour_pace(2, 6) == "slow"      # 0.33x
    assert hour_pace(6, 6) == "normal"
    assert hour_pace(5, None) == "unknown"
    assert hour_pace(5, 0) == "unknown"   # no baseline signal
