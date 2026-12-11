# tests/test_engine_orchestrator.py
import asyncio
from src.services.finder.engine import orchestrator as O
from src.services.finder.engine.types import TurnUnderstanding, Intent, LocationFrame, SearchAnchor, RankResult
from src.orchestrator.ask import sse_event

def _events(gen):
    async def run():
        out = []
        async for e in gen: out.append(e)
        return out
    return asyncio.run(run())

def _stub_all(monkeypatch, turn, anchor, result):
    monkeypatch.setattr("src.services.finder.coverage._db", lambda: None)
    monkeypatch.setattr(O, "_grounding", lambda: _aw([]))
    monkeypatch.setattr(O, "_vibe", lambda: _aw({}))
    monkeypatch.setattr(O, "_taste_prefs", lambda dev: _aw([]))   # no taste-confirm in tests
    monkeypatch.setattr(O, "_load_state", lambda db, sid: _aw({}))
    monkeypatch.setattr(O, "_taste_hint", lambda db, dev: _aw(""))
    monkeypatch.setattr(O, "understand_turn", lambda *a, **k: turn)
    async def _resolve(frame, gps, **k): return anchor
    monkeypatch.setattr(O, "resolve_anchor", _resolve)
    async def _ret(db, a, intent, r): return []
    monkeypatch.setattr(O, "retrieve", _ret)
    monkeypatch.setattr(O, "rank", lambda c, i, shown: result)
    async def _save(*a, **k): return None
    monkeypatch.setattr(O, "save_state", _save)
    async def _obs(*a, **k): return None
    monkeypatch.setattr(O, "observe_memory", _obs)
    async def _voice(result, intent, lang, hint, **kw):
        yield sse_event("token", {"text": "hi"})
    monkeypatch.setattr(O, "stream_voice", _voice)
    # dynamic area chips read the catalog — stub so the no-GPS test never hits real Mongo
    monkeypatch.setattr(O, "_top_areas", lambda limit=5: _aw(["bandra", "andheri"]))

def _aw(v):
    async def c(*a, **k): return v
    return c()

def test_search_emits_status_then_voice(monkeypatch):
    turn = TurnUnderstanding("new_search", Intent(categories=["cafe"]), LocationFrame(mode="here"))
    anchor = SearchAnchor(19.3, 72.8, "here", 1.5, 7.0)
    _stub_all(monkeypatch, turn, anchor, RankResult(pick={"name":"X","slug":"x"}))
    evs = _events(O.run_turn("a cafe near me", [], {"lat":19.3,"lng":72.8}, "dev", "s1"))
    types = [e.event for e in evs]
    assert types[0] == "status" and "token" in types and types[-1] == "done"

def test_no_gps_asks_for_area(monkeypatch):
    turn = TurnUnderstanding("new_search", Intent(), LocationFrame(mode="here"))
    _stub_all(monkeypatch, turn, None, RankResult(no_match=True))   # anchor None -> ask
    evs = _events(O.run_turn("near me", [], {}, "dev", "s1"))
    text = " ".join(str(e.data) for e in evs).lower()
    assert "area" in text and any(e.event == "chips" for e in evs)


def test_no_gps_persists_craving_and_offers_near_me(monkeypatch):
    # Regression: the area-ask must REMEMBER the craving (else the next turn re-asks it and
    # the flow loops 'craving? -> area? -> craving?'), and must offer a Near-me retry chip.
    turn = TurnUnderstanding("new_search", Intent(dish_terms=["frankie"]), LocationFrame(mode="here"))
    _stub_all(monkeypatch, turn, None, RankResult(no_match=True))
    saved = {}
    async def _save(db, sid, dev, **kw):
        saved.update(kw)
    monkeypatch.setattr(O, "save_state", _save)
    evs = _events(O.run_turn("frankie", [], {}, "dev", "s1"))
    assert (saved.get("intent") or {}).get("dish_terms") == ["frankie"]   # craving persisted
    import json
    labels = [c["label"] for e in evs if e.event == "chips"
              for c in json.loads(e.data)["chips"]]
    assert "Near me" in labels


def test_ip_coarse_location_searches_instead_of_asking(monkeypatch):
    # No GPS, but a coarse IP location -> search around it (don't dead-end on 'which area?').
    turn = TurnUnderstanding("new_search", Intent(categories=["biryani"]), LocationFrame(mode="here"))
    _stub_all(monkeypatch, turn, None, RankResult(pick={"name": "X", "slug": "x"}))  # resolve_anchor -> None
    evs = _events(O.run_turn("biryani near me", [], {"ip_lat": 19.06, "ip_lng": 72.83}, "dev", "s1"))
    text = " ".join(str(e.data) for e in evs)
    assert "Which area" not in text                       # IP gave us a location -> no area-ask
    assert any(e.event == "token" for e in evs)            # streamed a result instead
