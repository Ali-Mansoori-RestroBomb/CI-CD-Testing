from src.orchestrator.advisor import _score, _rank


def test_score_weights_impact_urgency_confidence():
    hi = _score({"impact_inr": 1000, "urgency": 1.0, "confidence": 1.0})
    lo = _score({"impact_inr": 1000, "urgency": 0.2, "confidence": 0.5})
    assert hi > lo > 0
    assert _score({"impact_inr": 0, "urgency": 1.0, "confidence": 1.0}) == 0  # no ₹ at stake → 0


def test_rank_sorts_and_truncates():
    items = [
        {"id": "a", "impact_inr": 100, "urgency": 0.5, "confidence": 0.5},
        {"id": "b", "impact_inr": 2000, "urgency": 1.0, "confidence": 1.0},
        {"id": "c", "impact_inr": 500, "urgency": 0.9, "confidence": 0.8},
    ]
    ranked = _rank(items, top_n=2)
    assert [r["id"] for r in ranked] == ["b", "c"]
    assert all("priority" in r for r in ranked)
