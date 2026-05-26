import json
from unittest.mock import patch, MagicMock
from src.services.finder.query_understanding import understand, _rule_based_parse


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


@patch("anthropic.Anthropic")
def test_understand_uses_claude_then_parses_json(mock_client_cls):
    mock_msg = MagicMock()
    mock_msg.content = [
        MagicMock(text=json.dumps({
            "mood": ["cozy"],
            "cuisine": ["Asian"],
            "budget_band": "mid",
            "occasion": "date",
            "area": "Bandra West",
            "dietary": [],
            "language": "en",
        }))
    ]
    mock_client_cls.return_value.messages.create.return_value = mock_msg
    q = understand("cozy asian place for a date in bandra under 1500")
    assert q.occasion == "date"
    assert "cozy" in q.mood
    assert q.area == "Bandra West"


@patch("anthropic.Anthropic")
def test_understand_falls_back_when_claude_errors(mock_client_cls):
    mock_client_cls.return_value.messages.create.side_effect = RuntimeError("api down")
    q = understand("cozy spot for a date in bandra")
    assert q.occasion == "date"
