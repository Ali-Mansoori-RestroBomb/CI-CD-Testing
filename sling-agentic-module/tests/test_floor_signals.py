# tests/test_floor_signals.py
from src.orchestrator.floor_signals import _rank_and_cap
from src.orchestrator import floor_signals as F

def _sig(id, urg, roles):
    return {"id": id, "type": "t", "severity": "warn", "roles": roles,
            "urgency": urg, "message": "m", "sub": "s", "action": None}

def test_rank_filters_by_role_sorts_and_caps():
    sigs = [_sig("a", 0.3, ["floor"]), _sig("b", 0.9, ["floor", "manager"]),
            _sig("c", 0.7, ["manager"]), _sig("d", 0.5, ["floor"])]
    out = _rank_and_cap(sigs, "floor", cap=3)
    assert [s["id"] for s in out] == ["b", "d", "a"]     # floor-only, urgency desc, top 3
    assert "c" not in [s["id"] for s in out]             # manager-only excluded
    assert "roles" not in out[0]                          # internal key stripped

def test_manager_sees_floor_and_manager():
    sigs = [_sig("a", 0.4, ["floor"]), _sig("c", 0.6, ["manager"])]
    out = _rank_and_cap(sigs, "manager", cap=3)
    assert {s["id"] for s in out} == {"a", "c"}           # manager is a superset

def test_cap_truncates():
    sigs = [_sig(str(i), i / 10, ["floor"]) for i in range(6)]
    assert len(_rank_and_cap(sigs, "floor", cap=3)) == 3


def test_forgotten_tab_signals_from_alerts():
    live = {"alerts": [{"kind": "forgotten_tab", "minutes": 25, "message": "Spot 25 min se open — bhula toh nahi?"},
                       {"kind": "stale_session", "minutes": 200, "message": "..."}]}
    sigs = F._forgotten_tab_signals(live)
    assert len(sigs) == 2                                  # both alert kinds surface
    ft = [s for s in sigs if s["type"] == "forgotten_tab"][0]
    assert ft["severity"] == "warn" and "floor" in ft["roles"] and "manager" in ft["roles"]
    assert "bhula" in ft["message"] and ft["action"] is None

def test_pace_busy_is_manager_and_floor():
    sigs = F._pace_signals({"mode": "busy", "openSpots": 5, "hourOrders": 12})
    assert sigs and sigs[0]["type"] == "pace"
    assert "manager" in sigs[0]["roles"]

def test_pace_normal_silent():
    assert F._pace_signals({"mode": "normal", "openSpots": 2, "hourOrders": 5}) == []

def test_slow_hour_is_manager_only():
    sigs = F._slow_hour_signals({"mode": "slow", "hourOrders": 2})
    assert sigs and sigs[0]["type"] == "slow_hour"
    assert sigs[0]["roles"] == ["manager"] and "slow" in sigs[0]["message"].lower()

def test_slow_hour_silent_when_not_slow():
    assert F._slow_hour_signals({"mode": "busy"}) == []


import asyncio
from unittest.mock import patch, AsyncMock

def test_compute_floor_signals_role_gated_and_capped():
    live = {"mode": "busy", "openSpots": 5, "hourOrders": 12,
            "alerts": [{"kind": "forgotten_tab", "minutes": 40, "message": "Spot 40 min open"}]}
    async def go(role):
        with patch.object(F, "compute_live_state", new=AsyncMock(return_value=live)), \
             patch.object(F, "get_profile", new=AsyncMock(return_value={"spotSemantics": {"kind": "slot"}})):
            return await F.compute_floor_signals("r1", role)
    floor = asyncio.run(go("floor"))
    mgr = asyncio.run(go("manager"))
    assert len(floor["signals"]) <= 3
    # slow_hour is manager-only → never in floor; manager gets forgotten+pace (slow_hour absent since busy)
    assert all(s["type"] != "slow_hour" for s in floor["signals"])
    assert any(s["type"] == "forgotten_tab" for s in floor["signals"])
    assert any(s["type"] == "pace" for s in mgr["signals"])

def test_compute_floor_signals_survives_failure():
    async def boom(*a, **k):
        raise RuntimeError("live down")
    async def go():
        with patch.object(F, "compute_live_state", new=AsyncMock(side_effect=boom)), \
             patch.object(F, "get_profile", new=AsyncMock(return_value=None)):
            return await F.compute_floor_signals("r1", "floor")
    assert asyncio.run(go()) == {"signals": []}


def test_rush_prep_from_festival():
    ext = {"festival": [{"name": "Diwali", "days_away": 1, "food": "mithai, gift boxes"}], "weather": None}
    sigs = F._rush_prep_signals(ext)
    assert sigs and sigs[0]["type"] == "rush_prep"
    assert "Diwali" in sigs[0]["message"] and "mithai" in sigs[0]["message"]
    assert sigs[0]["roles"] == ["manager", "floor"]

def test_rush_prep_from_weather_rain_when_no_festival():
    ext = {"festival": [], "weather": {"condition": "rain", "temp_c": 24}}
    sigs = F._rush_prep_signals(ext)
    assert sigs and "baarish" in sigs[0]["message"].lower()

def test_rush_prep_silent_when_nothing():
    assert F._rush_prep_signals({"festival": [], "weather": {"condition": "clear", "temp_c": 25}}) == []
    assert F._rush_prep_signals({"festival": [], "weather": None}) == []


def test_compute_includes_rush_prep_from_external():
    live = {"mode": "normal", "openSpots": 1, "hourOrders": 4, "alerts": []}
    ext = {"festival": [{"name": "Diwali", "days_away": 1, "food": "mithai"}], "weather": None}
    async def go():
        with patch.object(F, "compute_live_state", new=AsyncMock(return_value=live)), \
             patch.object(F, "get_external_context", new=AsyncMock(return_value=ext)), \
             patch.object(F, "get_profile", new=AsyncMock(return_value=None)):
            return await F.compute_floor_signals("r1", "manager")
    out = asyncio.run(go())
    assert any(s["type"] == "rush_prep" for s in out["signals"])

def test_compute_survives_external_failure():
    live = {"mode": "busy", "openSpots": 3, "hourOrders": 9, "alerts": []}
    async def boom(*a, **k):
        raise RuntimeError("weather down")
    async def go():
        with patch.object(F, "compute_live_state", new=AsyncMock(return_value=live)), \
             patch.object(F, "get_external_context", new=AsyncMock(side_effect=boom)), \
             patch.object(F, "get_profile", new=AsyncMock(return_value=None)):
            return await F.compute_floor_signals("r1", "manager")
    out = asyncio.run(go())
    assert any(s["type"] == "pace" for s in out["signals"])   # list survives; ambient signals still there


def test_score_upsell_prefers_slow_high_margin():
    cands = [
        {"id": "i1", "name": "Pancake", "price": 129, "margin": 90, "velocity": 2},    # slow + high margin → best
        {"id": "i2", "name": "Chai", "price": 49, "margin": 15, "velocity": 80},        # fast + low margin
        {"id": "i3", "name": "Fries", "price": 119, "margin": 40, "velocity": 40},
    ]
    best = F._score_upsell(cands, stats={})
    assert best["id"] == "i1" and best["reason"]

def test_score_upsell_converts_breaks_tie():
    cands = [{"id": "a", "name": "A", "price": 100, "margin": 50, "velocity": 10},
             {"id": "b", "name": "B", "price": 100, "margin": 50, "velocity": 10}]
    best = F._score_upsell(cands, stats={"b": {"rate": 0.9}, "a": {"rate": 0.1}})
    assert best["id"] == "b"     # same margin/velocity → the one that converts wins

def test_score_upsell_empty_none():
    assert F._score_upsell([], {}) is None


def test_upsell_signals_builds_from_candidates():
    cands = [{"id": "i1", "name": "Pancake", "price": 129, "margin": 90, "velocity": 2}]
    async def go():
        with patch.object(F, "_upsell_candidates", new=AsyncMock(return_value=cands)), \
             patch.object(F, "get_upsell_stats", new=AsyncMock(return_value={})):
            return await F._upsell_signals("r1")
    sigs = asyncio.run(go())
    assert sigs and sigs[0]["type"] == "upsell" and sigs[0]["roles"] == ["floor"]
    assert "Pancake" in sigs[0]["message"] and sigs[0]["action"]["tool"] is None  # info coach signal, no write

def test_upsell_signals_empty_when_no_candidates():
    async def go():
        with patch.object(F, "_upsell_candidates", new=AsyncMock(return_value=[])), \
             patch.object(F, "get_upsell_stats", new=AsyncMock(return_value={})):
            return await F._upsell_signals("r1")
    assert asyncio.run(go()) == []


def test_compute_includes_upsell():
    live = {"mode": "normal", "openSpots": 1, "hourOrders": 4, "alerts": []}
    ups = [{"id": "upsell:i1", "type": "upsell", "severity": "momentum", "roles": ["floor"],
            "urgency": 0.65, "message": "💰 Pancake becho", "sub": "", "action": None}]
    async def go():
        with patch.object(F, "compute_live_state", new=AsyncMock(return_value=live)), \
             patch.object(F, "get_external_context", new=AsyncMock(return_value={})), \
             patch.object(F, "get_profile", new=AsyncMock(return_value=None)), \
             patch.object(F, "_upsell_signals", new=AsyncMock(return_value=ups)):
            return await F.compute_floor_signals("r1", "floor")
    out = asyncio.run(go())
    assert any(s["type"] == "upsell" for s in out["signals"])


def test_coach_streak_fires_above_threshold():
    sigs = F._coach_signals({"hits_today": 7, "orders_last_hour": 3, "suggestions_last_hour": 2})
    ss = [s for s in sigs if s["type"] == "staff_streak"]
    assert ss and "7" in ss[0]["message"] and ss[0]["roles"] == ["floor"]

def test_coach_missed_fires_when_orders_no_suggestions():
    sigs = F._coach_signals({"hits_today": 0, "orders_last_hour": 8, "suggestions_last_hour": 0})
    assert any(s["type"] == "missed_upsell" for s in sigs)

def test_coach_silent_when_normal():
    assert F._coach_signals({"hits_today": 1, "orders_last_hour": 2, "suggestions_last_hour": 1}) == []

def test_compute_includes_coach_signals():
    live = {"mode": "normal", "openSpots": 1, "hourOrders": 4, "alerts": []}
    async def go():
        with patch.object(F, "compute_live_state", new=AsyncMock(return_value=live)), \
             patch.object(F, "get_external_context", new=AsyncMock(return_value={})), \
             patch.object(F, "get_profile", new=AsyncMock(return_value=None)), \
             patch.object(F, "_upsell_signals", new=AsyncMock(return_value=[])), \
             patch.object(F, "get_coach_metrics", new=AsyncMock(return_value={"hits_today": 7, "orders_last_hour": 3, "suggestions_last_hour": 2})):
            return await F.compute_floor_signals("r1", "floor")
    out = asyncio.run(go())
    assert any(s["type"] == "staff_streak" for s in out["signals"])
