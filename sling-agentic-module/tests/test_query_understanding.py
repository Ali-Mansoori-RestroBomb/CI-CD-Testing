import json
from unittest.mock import patch, MagicMock
from src.services.finder.query_understanding import understand, _rule_based_parse, _understand_impl_rules_only


def test_rule_based_parse_extracts_budget_under():
    q = _rule_based_parse("good asian in bandra under 1500")
    assert q.budget_band in ("value", "mid")
    assert "asian" in [c.lower() for c in q.cuisine]
    assert q.area and "bandra" in q.area.lower()


def test_rule_based_parse_extracts_date_occasion():
    q = _rule_based_parse("cozy spot for a date in bandra")
    assert q.occasion == "date"
    assert "cozy" in q.mood


def test_rule_based_parse_extracts_drinks_occasion():
    q = _rule_based_parse("where to drink in andheri")
    assert q.occasion == "drinks"


def test_understand_uses_resolver_then_parses_json(monkeypatch):
    """understand() routes the LLM parse through _resolve_intent; result is merged."""
    import src.services.finder.query_understanding as qu_mod
    qu_mod._understand_cached.cache_clear()
    monkeypatch.setattr(qu_mod, "_grounding_cached", lambda: [])
    monkeypatch.setattr(qu_mod, "_resolve_intent", lambda raw, grounding: {
        "mood": ["cozy"],
        "cuisine": ["Asian"],
        "budget_band": "mid",
        "occasion": "date",
        "area": "Bandra West",
        "dietary": [],
        "language": "en",
    })
    try:
        q = understand("cozy asian place for a date in bandra under 1500 rrtt")
    finally:
        qu_mod._understand_cached.cache_clear()
    assert q.occasion == "date"
    assert "cozy" in q.mood
    assert q.area == "Bandra West"


@patch("anthropic.Anthropic")
def test_understand_falls_back_when_claude_errors(mock_client_cls):
    mock_client_cls.return_value.messages.create.side_effect = RuntimeError("api down")
    q = understand("cozy spot for a date in bandra")
    assert q.occasion == "date"


# ── Fix 3: no_llm flag ─────────────────────────────────────────────────────────

def test_understand_no_llm_does_not_call_llm():
    """understand('...', no_llm=True) must skip the LLM unconditionally."""
    import src.services.finder.query_understanding as qu_mod

    llm_called = []

    def fake_complete(sys, raw, max_tokens=600):
        llm_called.append(raw)
        return '{"mood": [], "cuisine": [], "budget_band": "mid"}'

    original_mode = qu_mod._LLM_PARSE_MODE
    qu_mod._LLM_PARSE_MODE = "always"  # ensure LLM would normally run
    try:
        qu_mod._understand_cached.cache_clear()
        with patch("src.services.finder.query_understanding._cost_guard") as mock_guard, \
             patch("src.services.finder.llm_client.complete", side_effect=fake_complete):
            mock_guard.allow.return_value = True
            result = understand("biryani in bandra", no_llm=True)
    finally:
        qu_mod._LLM_PARSE_MODE = original_mode
        qu_mod._understand_cached.cache_clear()

    assert not llm_called, (
        f"LLM must not be called when no_llm=True; was called with: {llm_called}"
    )
    assert result.area and "bandra" in result.area.lower()


def test_understand_no_llm_returns_rules_parse():
    """understand(no_llm=True) must produce a valid rules-based parse."""
    import src.services.finder.query_understanding as qu_mod
    qu_mod._understand_cached.cache_clear()
    try:
        q = understand("veg biryani under 800 in andheri for family", no_llm=True)
    finally:
        qu_mod._understand_cached.cache_clear()
    assert q.area and "andheri" in q.area.lower()
    assert "biryani" in q.signature_dish_tokens
    assert q.budget_max_per_head_inr == 800


def test_understand_impl_rules_only_callable_directly():
    """_understand_impl_rules_only is the internal rules-only path for no_llm."""
    q = _understand_impl_rules_only("dal makhani in bandra")
    assert "dal makhani" in q.signature_dish_tokens
    assert q.area and "bandra" in q.area.lower()


# ── Best Value (paisa-vasool) intent detection — Task 1 ─────────────────────────
# value_intent is deterministic from the raw query and must survive whichever
# understand() path runs. Patch the parse mode to "off" so no LLM is touched.

@patch("src.services.finder.query_understanding._LLM_PARSE_MODE", "off")
def test_value_intent_detected():
    for q in ["best value dinner in bandra", "paisa vasool thali", "value for money biryani",
              "good but cheap cafe", "where's worth it near me", "bang for buck"]:
        sq = understand(q)
        assert sq.value_intent is True, q


@patch("src.services.finder.query_understanding._LLM_PARSE_MODE", "off")
def test_plain_cheap_is_not_value():
    sq = understand("cheapest food near me")
    assert sq.value_intent is False         # plain cheap → price_intent cheap, NOT value


@patch("src.services.finder.query_understanding._LLM_PARSE_MODE", "off")
def test_normal_query_no_value():
    sq = understand("romantic dinner in bandra")
    assert sq.value_intent is False


@patch("src.services.finder.query_understanding._LLM_PARSE_MODE", "off")
def test_value_intent_leans_price_cheap():
    sq = understand("bang for buck near me")
    assert sq.value_intent is True
    assert sq.price_intent == "cheap"


# ── Relevance Part A: food descriptors + cuisine intent ──────────────────────
# Patch the parse mode to "off" so these run deterministic + offline (no API).

@patch("src.services.finder.query_understanding._LLM_PARSE_MODE", "off")
def test_cheesy_expands_to_dishes_and_cuisine():
    sq = understand("something cheesy in bandra")
    toks = set(sq.signature_dish_tokens)
    assert toks & {"pizza", "pasta"}                       # cheesy → italian dishes
    assert "italian" in sq.cuisine_tokens


@patch("src.services.finder.query_understanding._LLM_PARSE_MODE", "off")
def test_creamy_expands():
    sq = understand("creamy pasta near me")
    assert "pasta" in sq.signature_dish_tokens
    assert "italian" in sq.cuisine_tokens or "continental" in sq.cuisine_tokens


@patch("src.services.finder.query_understanding._LLM_PARSE_MODE", "off")
def test_explicit_cuisine_extracted():
    assert "italian" in understand("italian food in andheri").cuisine_tokens
    assert "chinese" in understand("best chinese near me").cuisine_tokens
    assert "north indian" in understand("north indian in worli").cuisine_tokens


@patch("src.services.finder.query_understanding._LLM_PARSE_MODE", "off")
def test_vague_query_no_cuisine():
    sq = understand("good place in bandra")
    assert sq.cuisine_tokens == []            # no false cuisine intent
    assert sq.signature_dish_tokens == []


@patch("src.services.finder.query_understanding._LLM_PARSE_MODE", "off")
def test_literal_dish_still_works():
    assert "biryani" in understand("best biryani in andheri").signature_dish_tokens
