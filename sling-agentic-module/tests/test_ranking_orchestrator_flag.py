import importlib
from src.models.finder import StructuredQuery


def test_pick_scorer_returns_v2_when_flag_set(monkeypatch):
    monkeypatch.setenv("FINDER_RANKING_V2", "1")
    orch = importlib.import_module("src.services.finder.orchestrator")
    scorer = orch._pick_scorer()
    from src.services.finder.ranking.score_v2 import score_candidates_v2
    assert scorer is score_candidates_v2


def test_pick_scorer_defaults_to_v1(monkeypatch):
    monkeypatch.delenv("FINDER_RANKING_V2", raising=False)
    orch = importlib.import_module("src.services.finder.orchestrator")
    from src.services.finder.scoring import score_candidates as v1
    assert orch._pick_scorer() is v1


def test_v2_score_dict_exposes_match_strength_for_floor():
    from src.services.finder.ranking.score_v2 import score_one_v2
    s = score_one_v2({"finderSlug": "x", "name": "X", "cuisines": ["Bar"], "attributes": {}},
                     StructuredQuery(raw="biryani", signature_dish_tokens=["biryani"]))
    assert s["match_strength"] == 0.0  # a bar with no biryani → floor will fire
