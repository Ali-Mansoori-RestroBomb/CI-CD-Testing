from src.services.finder import query_understanding as qu


def test_resolver_drives_llm_parse(monkeypatch):
    monkeypatch.setattr(qu, "_grounding_cached", lambda: ["health food restaurant"])
    # resolver maps "salads and bowls" → health food category (rules parser does NOT)
    monkeypatch.setattr(qu, "_resolve_intent",
                        lambda raw, grounding: {"cuisine": ["health food", "salad"], "signature_dish_tokens": ["bowls"]})
    q = qu.understand("salads and bowls zzqq", no_llm=False)   # unique raw to dodge the LRU cache
    assert "health food" in q.cuisine_tokens


def test_resolver_none_falls_back_to_rules(monkeypatch):
    monkeypatch.setattr(qu, "_grounding_cached", lambda: [])
    monkeypatch.setattr(qu, "_resolve_intent", lambda raw, grounding: None)  # LLM failed
    # must not raise; returns a valid rules parse (the descriptor map still maps "healthy")
    q = qu.understand("healthy food wwxx", no_llm=False)
    assert "health food" in q.cuisine_tokens


def test_llm_parse_off_skips_resolver(monkeypatch):
    # the existing FINDER_LLM_PARSE=off path → rules only; resolver never called
    monkeypatch.setattr(qu, "_LLM_PARSE_MODE", "off")
    called = {"resolver": False}
    monkeypatch.setattr(qu, "_resolve_intent",
                        lambda raw, grounding: called.__setitem__("resolver", True) or {})
    qu.understand("salads and bowls yyzz", no_llm=False)
    assert called["resolver"] is False   # resolver not invoked when LLM parse is off
