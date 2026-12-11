# tests/test_awareness_profile.py
import asyncio
from datetime import datetime, timedelta
from unittest.mock import patch, AsyncMock, MagicMock
from src.awareness import profile as P

def _sessions(table_count, per_day, dwell, days=21):
    out = []
    for d in range(days):
        base = datetime(2026, 7, 1) + timedelta(days=d)
        for t in range(table_count):
            for k in range(per_day):
                st = base + timedelta(hours=19, minutes=t * 3 + k * dwell)
                out.append({"tableId": f"T{t}", "startedAt": st,
                            "endedAt": st + timedelta(minutes=dwell)})
    return out

def _orders(n, otype, hour=20):
    return [{"orderType": otype, "source": "direct", "tableType": "dine_in",
             "tableId": None if otype == "counter" else "T0", "total": 150,
             "createdAt": datetime(2026, 7, 1) + timedelta(days=i % 21, hours=hour),
             "placedAt": None} for i in range(n)]

def _run(fetch):
    with patch.object(P, "_fetch", new=AsyncMock(return_value=fetch)):
        return asyncio.run(P.compute_profile("69a9a9afd8c7faa0e4f76bf3"))

def test_ktown_profile_classifies_slot():
    fetch = {"orders": _orders(200, "counter"),
             "sessions": _sessions(20, 6, 9),      # 20 spots, 6/day, 9-min → slot
             "tables": [{"capacity": 1}] * 20,     # few seats vs spots
             "restaurant": {"segment": "qsr"}}
    prof = _run(fetch)
    assert prof["spotSemantics"]["kind"] == "slot"
    assert prof["channelMix"]["counter"] == 1.0
    assert prof["windowDays"] == 21 and prof["segment"] == "qsr"
    assert isinstance(prof["summary"], str) and prof["summary"]

def test_counter_venue_with_no_sessions_does_not_read_seat():
    # Pure counter venue: no table sessions, all counter orders, counter tables excluded from seating.
    # Must NOT falsely read "seat" — concurrency + seats-per-spot should abstain (stay humble).
    fetch = {"orders": _orders(150, "counter"),
             "sessions": [],
             "tables": [],   # counter-pickup tables are excluded by _fetch → no seating signal
             "restaurant": {"segment": "qsr"}}
    prof = _run(fetch)
    assert prof["spotSemantics"]["kind"] != "seat"
    assert prof["spotSemantics"]["concurrencyVsSeating"] is None
    assert prof["spotSemantics"]["seatsPerSpot"] is None

def test_tables_present_but_no_sessions_abstains_concurrency():
    # Dine-in tables exist but no sessions were logged → concurrency is UNKNOWN, must abstain (not 0.0→seat).
    fetch = {"orders": _orders(150, "counter"),
             "sessions": [],
             "tables": [{"capacity": 4}] * 5,
             "restaurant": {"segment": "qsr"}}
    prof = _run(fetch)
    assert prof["spotSemantics"]["concurrencyVsSeating"] is None

def test_sipkush_profile_classifies_seat():
    fetch = {"orders": _orders(120, "dine_in"),
             "sessions": _sessions(12, 1, 48),     # 12 tables, 1/day, 48-min → seat
             "tables": [{"capacity": 4}] * 12,
             "restaurant": {"segment": "cafe"}}
    prof = _run(fetch)
    assert prof["spotSemantics"]["kind"] == "seat"

def test_save_and_get_roundtrip():
    coll = MagicMock()
    coll.update_one = AsyncMock()
    coll.find_one = AsyncMock(return_value={"restaurantId": "r1", "spotSemantics": {"kind": "slot"}})
    with patch.object(P, "_coll", return_value=coll):
        asyncio.run(P.save_profile("r1", {"spotSemantics": {"kind": "slot"}}))
        got = asyncio.run(P.get_profile("r1"))
    coll.update_one.assert_awaited_once()
    assert got["spotSemantics"]["kind"] == "slot"

def test_no_db_degrades():
    with patch.object(P, "_coll", return_value=None):
        assert asyncio.run(P.get_profile("r1")) is None
