import json
import os
from unittest.mock import patch, MagicMock

# Set env var before importing the module under test
os.environ["GEMINI_API_KEY"] = "test-key"

from src.ingest.enrich_vibe import enrich_restaurant, _build_prompt, GEMINI_MODEL

SAMPLE_REVIEWS = [
    "Cozy little spot, perfect for date night. Live music on weekends.",
    "Lovely outdoor seating, gets crowded on Friday nights.",
    "Great cocktails, full bar, vibe is loungey."
]


def test_build_prompt_includes_reviews():
    p = _build_prompt("Test Cafe", "Bandra West", SAMPLE_REVIEWS)
    assert "Test Cafe" in p
    assert "Cozy little spot" in p
    assert "JSON" in p


@patch("src.ingest.enrich_vibe.genai.GenerativeModel")
def test_enrich_restaurant_parses_gemini_json(mock_model_cls):
    fake_response = MagicMock()
    fake_response.text = json.dumps({
        "ambience": ["cozy", "aesthetic"],
        "dj": False, "live_music": True, "bar": True, "outdoor": True,
        "seating_type": "table", "noise_level": "lively", "group_friendly": True,
        "confidence": 0.85
    })
    mock_model_cls.return_value.generate_content.return_value = fake_response
    attrs = enrich_restaurant("Test Cafe", "Bandra West", SAMPLE_REVIEWS, review_ids=["r1", "r2", "r3"])
    assert attrs.bar is True
    assert attrs.noise_level == "lively"
    assert "cozy" in attrs.ambience
    assert attrs.enrichment.confidence == 0.85
    assert attrs.enrichment.source.startswith("gemini")
