from src.services.finder import intent_resolver


def test_resolve_intent_returns_parse_dict(monkeypatch):
    # stub the LLM to return the health-food category for a bowls query
    monkeypatch.setattr(intent_resolver, "_llm_json",
                        lambda s, u: '{"cuisine": ["health food", "salad"], "signature_dish_tokens": ["bowls"]}')
    out = intent_resolver.resolve_intent("salads and bowls", ["health food restaurant", "salad shop"])
    assert out is not None
    assert "health food" in out["cuisine"]


def test_resolve_intent_strips_code_fences(monkeypatch):
    monkeypatch.setattr(intent_resolver, "_llm_json",
                        lambda s, u: '```json\n{"cuisine": ["cafe"]}\n```')
    out = intent_resolver.resolve_intent("a chill cafe", [])
    assert out == {"cuisine": ["cafe"]}


def test_resolve_intent_none_on_bad_json(monkeypatch):
    monkeypatch.setattr(intent_resolver, "_llm_json", lambda s, u: "not json at all")
    assert intent_resolver.resolve_intent("x", []) is None


def test_resolve_intent_none_on_llm_error(monkeypatch):
    def boom(s, u): raise RuntimeError("openai down")
    monkeypatch.setattr(intent_resolver, "_llm_json", boom)
    assert intent_resolver.resolve_intent("x", []) is None


def test_resolve_intent_none_on_non_dict(monkeypatch):
    monkeypatch.setattr(intent_resolver, "_llm_json", lambda s, u: '["a","b"]')
    assert intent_resolver.resolve_intent("x", []) is None


def test_resolve_intent_strips_bare_fence(monkeypatch):
    # Bare fence with no language tag
    monkeypatch.setattr(intent_resolver, "_llm_json",
                        lambda s, u: '```\n{"cuisine": ["cafe"]}\n```')
    out = intent_resolver.resolve_intent("a chill cafe", [])
    assert out == {"cuisine": ["cafe"]}


def test_resolve_intent_strips_uppercase_language_tag(monkeypatch):
    # Uppercase language tag
    monkeypatch.setattr(intent_resolver, "_llm_json",
                        lambda s, u: '```JSON\n{"cuisine": ["bbq"]}\n```')
    out = intent_resolver.resolve_intent("bbq place", [])
    assert out is not None
    assert "bbq" in out.get("cuisine", [])


def test_resolve_intent_strips_python_language_tag(monkeypatch):
    # Non-json language tag like 'python' — existing code breaks because
    # it only recognizes 'json' and blindly does [4:] stripping
    monkeypatch.setattr(intent_resolver, "_llm_json",
                        lambda s, u: '```python\n{"cuisine": ["seafood"]}\n```')
    out = intent_resolver.resolve_intent("seafood", [])
    assert out is not None
    assert "seafood" in out.get("cuisine", [])


def test_resolve_intent_coerces_scalar_cuisine_to_list(monkeypatch):
    # gpt-4o-mini sometimes returns cuisine as a bare string — must become a list
    monkeypatch.setattr(intent_resolver, "_llm_json",
                        lambda s, u: '{"cuisine": "healthy food restaurant", "dietary": "veg"}')
    out = intent_resolver.resolve_intent("salads and bowls", ["health food restaurant"])
    assert out["cuisine"] == ["healthy food restaurant"]
    assert out["dietary"] == ["veg"]


def test_resolve_intent_leaves_lists_untouched(monkeypatch):
    monkeypatch.setattr(intent_resolver, "_llm_json",
                        lambda s, u: '{"cuisine": ["bbq", "american"]}')
    out = intent_resolver.resolve_intent("bbq", [])
    assert out["cuisine"] == ["bbq", "american"]
