# tests/test_floor_signals.py
from src.orchestrator.floor_signals import _rank_and_cap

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
