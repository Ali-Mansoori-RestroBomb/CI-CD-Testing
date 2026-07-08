# tests/test_awareness_live.py
import asyncio
from datetime import datetime, timedelta, timezone
from unittest.mock import patch, AsyncMock

from src.awareness.live_state import interpret_open_spot, hour_pace
from src.awareness import live_state as L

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


NOW = datetime(2026, 7, 9, 20, 0, tzinfo=timezone.utc)   # 20:00 UTC

def _open(mins_ago):
    return {"startedAt": NOW - timedelta(minutes=mins_ago), "tableId": "T1"}

def _profile(kind, baseline_at_20=6.0):
    hb = [0.0] * 24; hb[20] = baseline_at_20
    return {"spotSemantics": {"kind": kind}, "rhythm": {"hourlyBaseline": hb}}

def _run(open_sessions, hour_orders, profile):
    fetch = {"open_sessions": open_sessions, "hour_orders": hour_orders, "profile": profile}
    with patch.object(L, "_fetch_live", new=AsyncMock(return_value=fetch)):
        return asyncio.run(L.compute_live_state("r1", now=NOW))

def test_slot_venue_flags_forgotten_tabs_and_busy():
    ls = _run([_open(30), _open(5), _open(45)], hour_orders=12, profile=_profile("slot"))
    assert ls["openSpots"] == 3
    assert ls["oldestOpenSpotMinutes"] == 45
    assert ls["spotKindNow"] == "slot"
    assert ls["mode"] == "busy"                               # 12 vs baseline 6 → 2x
    assert len(ls["alerts"]) == 2                             # the 30- and 45-min spots
    assert all(a["kind"] == "forgotten_tab" for a in ls["alerts"])

def test_seat_venue_same_open_spots_no_alerts():
    ls = _run([_open(30), _open(45)], hour_orders=3, profile=_profile("seat"))
    assert ls["openSpots"] == 2 and ls["alerts"] == []        # diners sitting 30-45 min is normal
    assert ls["mode"] == "slow"                               # 3 vs 6 → 0.5x

def test_no_profile_returns_counts_without_interpretation():
    ls = _run([_open(30)], hour_orders=5, profile=None)
    assert ls["openSpots"] == 1 and ls["hasProfile"] is False
    assert ls["spotKindNow"] is None and ls["alerts"] == [] and ls["mode"] == "unknown"

def test_naive_datetime_from_mongo_does_not_crash():
    naive = {"startedAt": NOW.replace(tzinfo=None) - timedelta(minutes=30), "tableId": "T1"}
    ls = _run([naive], hour_orders=1, profile=_profile("slot"))
    assert ls["openSpots"] == 1 and ls["alerts"] and ls["alerts"][0]["minutes"] == 30
