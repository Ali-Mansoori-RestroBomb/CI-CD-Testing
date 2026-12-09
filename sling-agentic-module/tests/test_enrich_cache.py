"""Tests for prompt-caching helpers in enrich_vibe.

Step 4 of the prompt-caching implementation:
  - _static_prefix() is constant (lru_cache) and large enough to cache (>1024 tokens)
  - _dynamic_suffix() carries the restaurant-specific data
  - _build_prompt() still includes all required fields (regression guard)
"""
from src.ingest.enrich_vibe import _static_prefix, _dynamic_suffix, _build_prompt


def test_static_prefix_is_constant_and_large():
    """_static_prefix() must return the byte-identical string on every call
    (ensured by lru_cache) and must be large enough that Anthropic will cache
    it (the minimum cacheable prefix is 1 024 tokens ~ 4 096 chars)."""
    a = _static_prefix()
    b = _static_prefix()
    assert a == b, "_static_prefix() is not byte-identical across calls"
    assert len(a) > 2000, (
        f"_static_prefix() is only {len(a)} chars — too small; "
        "verify the template split didn't accidentally drop content"
    )


def test_dynamic_suffix_contains_restaurant_data_not_static_prefix():
    """_dynamic_suffix() must carry the restaurant-specific values, and those
    values must NOT appear in _static_prefix() (verifies correct split)."""
    suf = _dynamic_suffix("Test Diner", "Bandra", ["great food"])
    assert "Test Diner" in suf, "name missing from dynamic suffix"
    assert "Bandra" in suf, "area missing from dynamic suffix"
    assert "great food" in suf, "review text missing from dynamic suffix"

    static = _static_prefix()
    assert "Test Diner" not in static, "restaurant name leaked into static prefix"


def test_build_prompt_still_contains_everything():
    """_build_prompt() must include the restaurant data AND the static
    instruction block (regression guard — nothing was silently dropped)."""
    p = _build_prompt("Khar Social", "Khar", ["lovely ambience"])
    # Dynamic data present
    assert "Khar Social" in p, "name missing from combined prompt"
    assert "Khar" in p, "area missing from combined prompt"
    assert "lovely ambience" in p, "review text missing from combined prompt"
    # Key fields from the static instruction block still present
    assert "price_tier" in p, "price_tier field definition dropped from prompt"
    assert "serves_as" in p, "serves_as field definition dropped from prompt"
    assert "FEW-SHOT EXAMPLES" in p, "few-shot block dropped from prompt"
    assert "FIELD RULES" in p, "FIELD RULES section dropped from prompt"


def test_static_prefix_contains_vocab_and_examples():
    """The static prefix must contain the expanded vocab lists and few-shot
    examples — if either is missing the model gets a degraded prompt."""
    static = _static_prefix()
    # Spot-check some closed vocab values (should be expanded inline)
    assert "karaoke_night" in static
    assert "halal_certified" in static
    assert "malvani" in static
    # Few-shot examples
    assert "Example A" in static
    assert "Example H" in static
