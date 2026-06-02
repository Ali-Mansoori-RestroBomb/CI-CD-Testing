import json
import os
from unittest.mock import patch, MagicMock

# Set env vars before importing the module under test
os.environ.setdefault("GEMINI_API_KEY", "test-key")
os.environ.setdefault("GROQ_API_KEY", "test-key")

from src.ingest.enrich_vibe import (
    enrich_restaurant,
    _build_prompt,
    _dynamic_suffix,
    _known_facts_line,
    _to_attrs,
    _SERVES_AS_VOCAB,
    GROQ_MODEL,
    GEMINI_MODEL,
)

SAMPLE_REVIEWS = [
    "Cozy little spot, perfect for date night. Live music on weekends.",
    "Lovely outdoor seating, gets crowded on Friday nights.",
    "Great cocktails, full bar, vibe is loungey.",
]


def test_build_prompt_includes_reviews():
    p = _build_prompt("Test Cafe", "Bandra West", SAMPLE_REVIEWS)
    assert "Test Cafe" in p
    assert "Cozy little spot" in p
    assert "JSON" in p


@patch("groq.Groq")
def test_enrich_restaurant_groq_parses_json(mock_groq_cls, monkeypatch):
    monkeypatch.setenv("ENRICH_PROVIDER", "groq")
    fake_choice = MagicMock()
    fake_choice.message.content = json.dumps({
        "ambience": ["cozy", "aesthetic"],
        "dj": False, "live_music": True, "bar": True, "outdoor": True,
        "seating_type": "table", "noise_level": "lively", "group_friendly": True,
        "confidence": 0.85,
    })
    fake_resp = MagicMock()
    fake_resp.choices = [fake_choice]
    mock_groq_cls.return_value.chat.completions.create.return_value = fake_resp

    attrs = enrich_restaurant(
        "Test Cafe", "Bandra West", SAMPLE_REVIEWS, review_ids=["r1", "r2"]
    )
    assert attrs.bar is True
    assert attrs.noise_level == "lively"
    assert "cozy" in attrs.ambience
    assert attrs.enrichment.confidence == 0.85
    assert GROQ_MODEL in attrs.enrichment.source


@patch("google.generativeai.GenerativeModel")
def test_enrich_restaurant_gemini_parses_json(mock_model_cls, monkeypatch):
    monkeypatch.setenv("ENRICH_PROVIDER", "gemini")
    fake_response = MagicMock()
    fake_response.text = json.dumps({
        "ambience": ["lively"],
        "dj": True, "live_music": False, "bar": True, "outdoor": False,
        "seating_type": "bar", "noise_level": "lively", "group_friendly": True,
        "confidence": 0.7,
    })
    mock_model_cls.return_value.generate_content.return_value = fake_response

    attrs = enrich_restaurant(
        "Loud Bar", "Lower Parel", SAMPLE_REVIEWS, review_ids=["r1"]
    )
    assert attrs.dj is True
    assert attrs.bar is True
    assert GEMINI_MODEL in attrs.enrichment.source


def test_enrich_restaurant_no_reviews_returns_stub(monkeypatch):
    monkeypatch.setenv("ENRICH_PROVIDER", "groq")
    attrs = enrich_restaurant("X", "Y", [], review_ids=[])
    assert attrs.enrichment.confidence == 0.0
    assert "noreviews" in attrs.enrichment.source


def test_to_attrs_builds_review_intelligence_fields_with_cleaning():
    data = {
        "genuine_love": 0.85, "gem_signal": 0.7,
        "serves_as": ["dessert", "ice_cream", "NOT_A_REAL_TAG"],
        "sample_implied_rating": 4.9,
        "signature_dishes": ["kulfi falooda"],
    }
    a = _to_attrs(data, "anthropic", [])
    assert a.genuine_love == 0.85 and a.gem_signal == 0.7
    assert a.serves_as == ["dessert", "ice_cream"]
    assert a.sample_implied_rating == 4.9


def test_to_attrs_clamps_and_defaults():
    a = _to_attrs({"genuine_love": 5, "gem_signal": -1, "sample_implied_rating": 99}, "x", [])
    assert a.genuine_love == 1.0 and a.gem_signal == 0.0
    assert a.sample_implied_rating == 5.0
    a2 = _to_attrs({}, "x", [])
    assert a2.genuine_love == 0.0 and a2.serves_as == [] and a2.sample_implied_rating is None


def test_serves_as_vocab_has_the_gate_values():
    for v in ["dessert", "ice_cream", "savory_snack", "full_meal", "cafe", "bakery_savory"]:
        assert v in _SERVES_AS_VOCAB


# ── Task 5: Google ground-truth attributes anchor the prompt ───────────────

GOOGLE_ATTRS = {
    "servesAlcohol": True,
    "dietary": ["vegetarian_options", "halal"],
    "wheelchairAccessible": True,
    "acceptsReservations": True,
    "amenities": ["air_conditioning"],
    "atmosphere": ["romantic"],
    "goodForKids": True,
    "parking": ["valet"],
}


def test_known_facts_line_renders_high_signal_facts():
    line = _known_facts_line(GOOGLE_ATTRS)
    assert "serves alcohol" in line
    assert "vegetarian_options" in line and "halal" in line
    assert "wheelchair accessible" in line
    assert "accepts reservations" in line
    assert "air-conditioned" in line
    assert "romantic" in line
    assert "good for kids" in line
    assert "valet" in line


def test_known_facts_line_empty_when_absent():
    assert _known_facts_line(None) == ""
    assert _known_facts_line({}) == ""


def test_dynamic_suffix_includes_known_facts_when_attributes_present():
    suf = _dynamic_suffix("Test Diner", "Bandra", ["great food"], GOOGLE_ATTRS)
    # A clearly-marked ground-truth / known-facts section anchoring the model.
    assert "GOOGLE-CONFIRMED FACTS" in suf
    assert "serves alcohol" in suf
    assert "wheelchair accessible" in suf
    assert "romantic" in suf
    assert "valet" in suf


def test_dynamic_suffix_unchanged_when_attributes_absent():
    """Graceful degradation: no attributes → byte-identical to the old prompt."""
    without = _dynamic_suffix("Test Diner", "Bandra", ["great food"])
    explicit_none = _dynamic_suffix("Test Diner", "Bandra", ["great food"], None)
    explicit_empty = _dynamic_suffix("Test Diner", "Bandra", ["great food"], {})
    assert without == explicit_none == explicit_empty
    assert "GOOGLE-CONFIRMED FACTS" not in without


def test_build_prompt_anchors_to_google_facts():
    p = _build_prompt("Test Diner", "Bandra", ["great food"], GOOGLE_ATTRS)
    assert "GOOGLE-CONFIRMED FACTS" in p
    assert "serves alcohol" in p
    # Static prefix must remain intact (cache-prefix preserved).
    assert "FEW-SHOT EXAMPLES" in p
