from unittest.mock import patch, MagicMock
from src.services.finder.explainer import explain, _rule_based_explain
from src.models.finder import StructuredQuery


DOC = {
    "name": "Bombay Canteen",
    "area": "Lower Parel",
    "attributes": {"ambience": ["lively"], "bar": True, "noiseLevel": "lively"},
    "sources": {"google": {"rating": 4.5, "reviewCount": 2000}},
}


def test_rule_based_explain_mentions_attribute_match():
    q = StructuredQuery(raw="lively bar in lower parel", occasion="drinks")
    s = _rule_based_explain(DOC, q)
    assert "Bombay Canteen" in s
    assert any(k in s.lower() for k in ["bar", "lively", "drinks"])


@patch("anthropic.Anthropic")
def test_explain_uses_claude(mock_cls):
    msg = MagicMock()
    msg.content = [MagicMock(text="Bombay Canteen — buzzing bar in Lower Parel, perfect for drinks tonight.")]
    mock_cls.return_value.messages.create.return_value = msg
    q = StructuredQuery(raw="lively bar in lower parel", occasion="drinks", language="en")
    out = explain(DOC, q)
    assert "Bombay Canteen" in out


@patch("anthropic.Anthropic")
def test_explain_falls_back_on_error(mock_cls):
    mock_cls.return_value.messages.create.side_effect = RuntimeError("boom")
    q = StructuredQuery(raw="drinks", occasion="drinks")
    out = explain(DOC, q)
    assert "Bombay Canteen" in out
