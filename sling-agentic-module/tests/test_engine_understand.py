from src.services.finder.engine import understand as U


def _stub(monkeypatch, payload):
    import json
    monkeypatch.setattr(U, "_llm_json", lambda s, u: json.dumps(payload))


def test_new_search_with_vibe_and_budget(monkeypatch):
    _stub(monkeypatch, {"turn_type": "new_search",
                        "intent": {"mood": ["cozy", "romantic"], "budget_max_inr": 1500},
                        "location": {"mode": "here"}, "language": "en"})
    t = U.understand_turn("cozy romantic date under 1500", state={}, gps_present=True,
                          memory_hint="", grounding=["cafe"])
    assert t.turn_type == "new_search" and t.intent.budget_max_inr == 1500
    assert "cozy" in t.intent.mood and t.location.mode == "here"


def test_more_turn_is_routed(monkeypatch):
    _stub(monkeypatch, {"turn_type": "more", "intent": {}, "location": {"mode": "here"}})
    assert U.understand_turn("any more places?", {"intent": {"mood": ["cozy"]}}, True, "", []).turn_type == "more"


def test_place_question(monkeypatch):
    _stub(monkeypatch, {"turn_type": "place_question", "intent": {}, "location": {"mode": "unspecified"},
                        "place_query": {"name": "chadhas", "sub_question": "what_to_order"}})
    t = U.understand_turn("what to order at chadhass", {}, True, "", [])
    assert t.turn_type == "place_question" and t.place_query["name"] == "chadhas"


def test_scalar_coerced_to_list(monkeypatch):
    _stub(monkeypatch, {"turn_type": "new_search", "intent": {"categories": "health food"}, "location": {"mode": "here"}})
    t = U.understand_turn("salads", {}, True, "", ["health food"])
    assert t.intent.categories == ["health food"]


def test_llm_failure_falls_back_to_rules(monkeypatch):
    def boom(s, u): raise RuntimeError("down")
    monkeypatch.setattr(U, "_llm_json", boom)
    t = U.understand_turn("cozy date", {}, True, "", [])
    assert t.turn_type in ("new_search", "chit_chat") and isinstance(t.intent.mood, list)


def test_invalid_turn_type_coerced_to_new_search(monkeypatch):
    _stub(monkeypatch, {"turn_type": "garbage_value", "intent": {}, "location": {"mode": "here"}})
    t = U.understand_turn("whatever", {}, True, "", [])
    assert t.turn_type == "new_search"
